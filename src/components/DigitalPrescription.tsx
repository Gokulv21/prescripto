import React, { useRef, useState, useEffect, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import { 
    Maximize2, Minimize2, Trash2, Save, Undo, Redo, X, 
    Eraser, PenTool, Circle, Plus, ChevronLeft, ChevronRight, 
    Tablet, Settings2, AlertTriangle, Scissors, Copy, ClipboardPaste, BookOpen, GripVertical, Check,
    Highlighter, Minus, Square, Paintbrush, SprayCan, Pencil, RotateCw, PenLine
} from 'lucide-react';
import { computePointMetrics, type PressureCurveMode } from '@/lib/canvas/pressureEngine';
import { renderStampBrush, buildVectorBrushPath2D, BRUSH_SPECS, type BrushId } from '@/lib/canvas/brushEngine';
import { isScribbleEraseGesture } from '@/lib/canvas/quickShape';
import { saveDraftIDB, loadDraftIDB } from '@/lib/draftStorage';
import PrescriptionTemplate from './PrescriptionTemplate';
import { getStroke } from 'perfect-freehand';
import { polygonContains } from 'd3-polygon';
import { useGesture } from '@use-gesture/react';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

export interface HandwrittenSnippet {
    id?: string;
    name: string;
    paths: any[];
    created_at?: string;
    clinic_id?: string | null;
    doctor_id?: string | null;
}

interface DigitalPrescriptionProps {
    patient: any;
    visit: any;
    initialPaths?: any[]; // For backward compatibility or if we only have one page
    initialPages?: any[][]; // Better for multi-page
    onSave: (imageData: string | string[] | null, pages: any[][]) => void;
    onPathsChange?: (pages: any[][]) => void;
    onClose: () => void;
    // Doctor & Clinic Identity Props
    doctorId?: string;
    clinicId?: string;
    doctorName?: string;
    doctorQualifications?: string;
    doctorRegId?: string;
    clinicName?: string;
    clinicAddress?: string;
    clinicPhone?: string;
    clinicLogo?: string | null;
    clinicWatermark?: string | null;
    clinicCaption?: string | null;
    headerMode?: 'name' | 'logo' | 'both';
}

type PathPoint = { x: number; y: number; pressure?: number; tiltX?: number; tiltY?: number; t?: number };
type DrawnPath = {
    points: PathPoint[];
    color: string;
    size: number;
    isEraser?: boolean;
    isHighlighter?: boolean;
    isLine?: boolean;
    isCircle?: boolean;
    isRect?: boolean;
    isTriangle?: boolean;
    isArrow?: boolean;
    isHeart?: boolean;
    brush?: BrushId;
    opacity?: number;
};
type NormalizedBBox = { minX: number; maxX: number; minY: number; maxY: number };

// Module-level WeakMaps cache perfect-freehand Path2D geometry and normalized bboxes per immutable DrawnPath
const strokePathCache = new WeakMap<DrawnPath, { key: string; path2d: Path2D }>();
const pathBBoxCache = new WeakMap<DrawnPath, NormalizedBBox>();

function getPathNormalizedBBox(path: DrawnPath): NormalizedBBox {
    const cached = pathBBoxCache.get(path);
    if (cached) return cached;

    const pts = path.points;
    let minX = pts[0].x;
    let maxX = minX;
    let minY = pts[0].y;
    let maxY = minY;
    for (let i = 1; i < pts.length; i++) {
        const px = pts[i].x;
        const py = pts[i].y;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
    }
    const bbox = { minX, maxX, minY, maxY };
    pathBBoxCache.set(path, bbox);
    return bbox;
}

const DEFAULT_TOOL_SIZES: Record<string, number> = {
    inkPen: 4,
    monoline: 4,
    pencil: 4,
    marker: 6,
    paint: 6,
    airbrush: 8,
    eraser: 7,
};

function loadCanvasPrefs(prefsKey: string) {
    try {
        const raw = localStorage.getItem(prefsKey);
        if (!raw) return null;
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

export default function DigitalPrescription({
    patient,
    visit,
    initialPaths = [],
    initialPages,
    onSave,
    onPathsChange,
    onClose,
    doctorId,
    clinicId,
    doctorName,
    doctorQualifications,
    doctorRegId,
    clinicName,
    clinicAddress,
    clinicPhone,
    clinicLogo,
    clinicWatermark,
    clinicCaption,
    headerMode
}: DigitalPrescriptionProps) {
    const [mounted, setMounted] = React.useState(false);
    React.useEffect(() => {
        setMounted(true);
    }, []);

    const canvasRef = useRef<HTMLCanvasElement>(null);
    const staticCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const scrollContainerRef = useRef<HTMLDivElement>(null);
    const eraserCursorRef = useRef<HTMLDivElement>(null);
    const hoverCursorRef = useRef<HTMLDivElement>(null);
    const toolbarRef = useRef<HTMLDivElement>(null);
    const [isEnlarged, setIsEnlarged] = useState(false);
    const [scale, setScale] = useState(1);

    const effectiveClinicId = clinicId || visit?.clinic_id || '';
    const effectiveDoctorId = doctorId || visit?.assigned_doctor_id || '';
    const canvasPrefsKey = `prescripto_canvas_prefs_${effectiveDoctorId || 'default'}`;
    const initialPrefs = useMemo(() => loadCanvasPrefs(canvasPrefsKey), [canvasPrefsKey]);

    // Drawing State (Default: Ink Pen at size 4 == previous size 1; 1..3 are ultra-fine)
    const [penColor, setPenColor] = useState<string>(() => initialPrefs?.penColor || '#00009F');
    const [toolSizes, setToolSizes] = useState<Record<string, number>>(() => ({
        ...DEFAULT_TOOL_SIZES,
        ...(initialPrefs?.toolSizes || {}),
    }));
    const [isSlidingSize, setIsSlidingSize] = useState(false);
    const [sliderTilt, setSliderTilt] = useState(0);
    const lastSizeValRef = useRef({ val: 4, ts: 0 });
    const sliderTiltTimerRef = useRef<number | null>(null);
    const tempEraserTipRef = useRef(false);

    // Draggable Floating Toolbar State + Velocity Tilt
    const [toolbarPos, setToolbarPos] = useState({ x: 0, y: 8 });
    const [toolbarTilt, setToolbarTilt] = useState(0);
    const isDraggingToolbarRef = useRef(false);
    const dragStartRef = useRef({ x: 0, y: 0 });
    const lastToolbarDragRef = useRef({ x: 0, ts: 0 });
    const toolbarTiltTimerRef = useRef<number | null>(null);
    const dashOffsetRef = useRef(0);

    const syncLayoutRefs = useRef<{
        fitCanvas: () => void;
        redrawStatic: (p: DrawnPath[]) => void;
        redrawPage: () => void;
        pages: DrawnPath[][];
        pageIndex: number;
    }>({
        fitCanvas: () => {},
        redrawStatic: () => {},
        redrawPage: () => {},
        pages: [[]],
        pageIndex: 0,
    });

    useEffect(() => {
        const syncLayoutForOrientation = () => {
            const isTabletPortrait = window.innerWidth >= 768 && window.innerWidth <= 1024 && window.innerHeight > window.innerWidth;
            setToolbarPos((prev) => {
                const maxOffsetX = Math.max(40, Math.floor(window.innerWidth * 0.36));
                const maxY = Math.max(100, window.innerHeight - 72);
                const defaultY = isTabletPortrait ? 135 : 20;
                return {
                    x: Math.max(-maxOffsetX, Math.min(maxOffsetX, prev.x)),
                    y: Math.min(maxY, prev.y === 135 || prev.y === 20 ? defaultY : prev.y),
                };
            });
            const s = syncLayoutRefs.current;
            s.fitCanvas();
            s.redrawStatic(s.pages[s.pageIndex] || []);
            s.redrawPage();
        };
        syncLayoutForOrientation();
        window.addEventListener('resize', syncLayoutForOrientation);
        window.addEventListener('orientationchange', syncLayoutForOrientation);
        return () => {
            window.removeEventListener('resize', syncLayoutForOrientation);
            window.removeEventListener('orientationchange', syncLayoutForOrientation);
        };
    }, []);

    const handleToolbarPointerDown = (e: React.PointerEvent) => {
        const target = e.target as HTMLElement;
        const dragHandle = target.closest('.drag-handle');
        if (!dragHandle) return;
        
        isDraggingToolbarRef.current = true;
        dragStartRef.current = { x: e.clientX - toolbarPos.x, y: e.clientY - toolbarPos.y };
        lastToolbarDragRef.current = { x: e.clientX, ts: performance.now() };
        dragHandle.setPointerCapture(e.pointerId);
    };

    const handleToolbarPointerMove = (e: React.PointerEvent) => {
        const toolbarGesture = toolbarTapGesturesRef.current.get(e.pointerId);
        if (toolbarGesture && (Math.abs(e.clientX - toolbarGesture.x) > 8 || Math.abs(e.clientY - toolbarGesture.y) > 8)) {
            toolbarGesture.moved = true;
        }
        if (!isDraggingToolbarRef.current) return;
        const now = performance.now();
        const dt = Math.max(4, now - lastToolbarDragRef.current.ts);
        const vx = (e.clientX - lastToolbarDragRef.current.x) / dt;
        lastToolbarDragRef.current = { x: e.clientX, ts: now };
        const nextTilt = Math.max(-7, Math.min(7, vx * 5.5));
        setToolbarTilt(nextTilt);
        if (toolbarTiltTimerRef.current) window.clearTimeout(toolbarTiltTimerRef.current);
        toolbarTiltTimerRef.current = window.setTimeout(() => setToolbarTilt(0), 90);

        const rawX = e.clientX - dragStartRef.current.x;
        const rawY = e.clientY - dragStartRef.current.y;
        const maxOffsetX = Math.max(40, Math.floor(window.innerWidth * 0.38));
        const maxY = Math.max(100, window.innerHeight - 72);
        setToolbarPos({
            x: Math.max(-maxOffsetX, Math.min(maxOffsetX, rawX)),
            y: Math.max(8, Math.min(maxY, rawY)),
        });
    };

    const handleToolbarPointerUp = (e: React.PointerEvent) => {
        toolbarTapGesturesRef.current.delete(e.pointerId);
        if (!isDraggingToolbarRef.current) return;
        isDraggingToolbarRef.current = false;
        setToolbarTilt(0);
        const target = e.target as HTMLElement;
        const dragHandle = target.closest('.drag-handle');
        if (dragHandle) {
            try { dragHandle.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
        }
    };

    // Lasso and Selection State
    const [activeBrush, setActiveBrush] = useState<BrushId>(() => initialPrefs?.activeBrush || 'inkPen');
    const [toolMode, setToolMode] = useState<'pen' | 'highlighter' | 'line' | 'circle' | 'rect' | 'eraser' | 'lasso' | 'select'>(() =>
        initialPrefs?.activeBrush === 'marker' ? 'highlighter' : 'pen'
    );
    const [penOpacity, setPenOpacity] = useState<number>(() => typeof initialPrefs?.penOpacity === 'number' ? initialPrefs.penOpacity : 1);
    const [pressureCurve, setPressureCurve] = useState<PressureCurveMode>(() => initialPrefs?.pressureCurve || 'linear');
    const [stabilisation, setStabilisation] = useState<number>(() => typeof initialPrefs?.stabilisation === 'number' ? initialPrefs.stabilisation : 35);
    const [recentColors, setRecentColors] = useState<string[]>(() => Array.isArray(initialPrefs?.recentColors) ? initialPrefs.recentColors : ['#0f172a', '#00009F', '#dc2626', '#16a34a']);
    const [isBrushPanelOpen, setIsBrushPanelOpen] = useState(false);
    const isEraser = toolMode === 'eraser';
    const [eraserMode, setEraserMode] = useState<'precision' | 'stroke'>(() => initialPrefs?.eraserMode || 'precision');

    const activeToolSizeKey =
        toolMode === 'eraser'
            ? 'eraser'
            : toolMode === 'line' || toolMode === 'circle' || toolMode === 'rect'
            ? toolMode
            : activeBrush;

    const penSize = toolSizes[activeToolSizeKey] ?? 4;
    const eraserSize = toolSizes.eraser ?? 7;

    const setPenSize = (val: number) => {
        setToolSizes((prev) => ({ ...prev, [activeToolSizeKey]: val }));
    };
    const setEraserSize = (val: number) => {
        setToolSizes((prev) => ({ ...prev, eraser: val }));
    };

    useEffect(() => {
        try {
            localStorage.setItem(
                canvasPrefsKey,
                JSON.stringify({
                    activeBrush,
                    penColor,
                    penOpacity,
                    pressureCurve,
                    stabilisation,
                    eraserMode,
                    recentColors,
                    toolSizes,
                })
            );
        } catch {
            // ignore storage errors
        }
    }, [canvasPrefsKey, activeBrush, penColor, penOpacity, pressureCurve, stabilisation, eraserMode, recentColors, toolSizes]);

    const renderBrushIcon = (bid: BrushId, className = 'w-4 h-4') => {
        if (bid === 'inkPen') return <PenTool className={`${className} text-blue-600`} />;
        if (bid === 'monoline') return <PenLine className={`${className} text-emerald-600`} />;
        if (bid === 'pencil') return <Pencil className={`${className} text-slate-600 dark:text-slate-300`} />;
        if (bid === 'marker') return <Highlighter className={`${className} text-amber-500`} />;
        if (bid === 'paint') return <Paintbrush className={`${className} text-violet-600`} />;
        return <SprayCan className={`${className} text-cyan-600`} />;
    };
    const lastEraserPosRef = useRef<{ x: number; y: number } | null>(null);
    const eraserModifiedRef = useRef<boolean>(false);
    const currentPagePathsRef = useRef<DrawnPath[]>([]);
    const [lassoPath, setLassoPath] = useState<{x: number, y: number}[]>([]);
    const [selectedPathIndices, setSelectedPathIndices] = useState<number[]>([]);
    const [isDraggingSelection, setIsDraggingSelection] = useState(false);
    const [dragStartPos, setDragStartPos] = useState({x: 0, y: 0});
    const [dragOffset, setDragOffset] = useState({x: 0, y: 0});
    const [isResizingSelection, setIsResizingSelection] = useState(false);
    const [scaleFactor, setScaleFactor] = useState(1);
    const [resizeStartPos, setResizeStartPos] = useState({ x: 0, y: 0 });
    const resizeBoundsRef = useRef({ minX: 0, minY: 0, maxX: 0, maxY: 0 });

    const getStorageKey = (cId: string, dId?: string) => cId ? `prescripto_snippets_${cId}_${dId || 'common'}` : null;

    const persistSnippetsCache = async (key: string | null, items: HandwrittenSnippet[]): Promise<boolean> => {
        if (!key) return false;
        // Primary durable store: IndexedDB (no 5MB quota crash)
        const idbOk = await saveDraftIDB(key, items);
        let lsOk = false;
        try {
            const serialized = JSON.stringify(items);
            if (serialized.length < 100_000) {
                localStorage.setItem(key, serialized);
                lsOk = true;
            } else {
                // Keep localStorage clean so consultation metadata & tool prefs never hit QuotaExceededError
                localStorage.removeItem(key);
            }
        } catch {
            try { localStorage.removeItem(key); } catch { /* ignore */ }
        }
        return idbOk || lsOk;
    };

    const [savedProtocols, setSavedProtocols] = useState<HandwrittenSnippet[]>(() => {
        if (!effectiveClinicId) return [];
        const key = getStorageKey(effectiveClinicId, effectiveDoctorId);
        if (!key) return [];
        try {
            return JSON.parse(localStorage.getItem(key) || '[]');
        } catch {
            return [];
        }
    });
    const [isDropdownOpen, setIsDropdownOpen] = useState(false);
    const dropdownRef = React.useRef<HTMLDivElement>(null);
    const [isActionsMenuOpen, setIsActionsMenuOpen] = useState(false);
    const actionsMenuRef = React.useRef<HTMLDivElement>(null);
    const brushPanelRef = React.useRef<HTMLDivElement>(null);
    const [isColorPanelOpen, setIsColorPanelOpen] = useState(false);
    const colorPanelRef = React.useRef<HTMLDivElement>(null);
    const customColorInputRef = React.useRef<HTMLInputElement>(null);

    const closeOtherMenus = (keep?: 'brush' | 'color' | 'snippets' | 'actions') => {
        if (keep !== 'brush') setIsBrushPanelOpen(false);
        if (keep !== 'color') setIsColorPanelOpen(false);
        if (keep !== 'snippets') setIsDropdownOpen(false);
        if (keep !== 'actions') setIsActionsMenuOpen(false);
    };

    // Deduplicate Apple Pencil pointerup vs trailing synthetic click & prevent stylus micro-bounce double-toggles
    const lastToolbarActionTsRef = React.useRef<Record<string, number>>({});
    const lastPenUpTsRef = React.useRef<Record<string, number>>({});
    const toolbarTapGesturesRef = React.useRef<Map<number, { x: number; y: number; moved: boolean }>>(new Map());
    const createToolbarTapProps = (key: string, action: () => void) => ({
        onPointerDown: (e: React.PointerEvent) => {
            toolbarTapGesturesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY, moved: false });
            e.stopPropagation();
        },
        onPointerUp: (e: React.PointerEvent) => {
            const now = performance.now();
            const gesture = toolbarTapGesturesRef.current.get(e.pointerId);
            toolbarTapGesturesRef.current.delete(e.pointerId);
            if (gesture?.moved) {
                // A drag/scroll ending over a snippet row must never activate that row.
                lastPenUpTsRef.current[key] = now;
                return;
            }
            if (e.pointerType !== 'pen') return;
            e.preventDefault();
            e.stopPropagation();
            if (now - (lastToolbarActionTsRef.current[key] || 0) < 350) return;
            lastPenUpTsRef.current[key] = now;
            lastToolbarActionTsRef.current[key] = now;
            action();
        },
        onClick: (e: React.MouseEvent) => {
            e.stopPropagation();
            const now = performance.now();
            if (now - (lastPenUpTsRef.current[key] || 0) < 550) return;
            if (now - (lastToolbarActionTsRef.current[key] || 0) < 280) return;
            lastToolbarActionTsRef.current[key] = now;
            action();
        },
    });

    // Save Snippet Dialog State
    const [isSaveSnippetModalOpen, setIsSaveSnippetModalOpen] = useState(false);
    const [snippetNameInput, setSnippetNameInput] = useState('');
    const [snippetSaveTarget, setSnippetSaveTarget] = useState<'selection' | 'current_page'>('current_page');
    const [isSavingSnippet, setIsSavingSnippet] = useState(false);
    const [deleteSnippetTarget, setDeleteSnippetTarget] = useState<{ index: number; item: HandwrittenSnippet } | null>(null);

    // Load & sync snippets from Supabase strictly isolated by clinic and doctor
    useEffect(() => {
        // Automatically purge any obsolete global snippets key to guarantee zero cross-tenant contamination
        try {
            localStorage.removeItem('handwritten_protocols');
        } catch { /* ignore */ }

        if (!effectiveClinicId) {
            setSavedProtocols([]);
            return;
        }

        const key = getStorageKey(effectiveClinicId, effectiveDoctorId);
        let isSubscribed = true;
        if (key) {
            try {
                const rawCached = JSON.parse(localStorage.getItem(key) || '[]');
                const validCached = Array.isArray(rawCached)
                    ? rawCached.filter((s: HandwrittenSnippet) => s.clinic_id === effectiveClinicId && (!s.doctor_id || !effectiveDoctorId || s.doctor_id === effectiveDoctorId))
                    : [];
                if (validCached.length > 0) setSavedProtocols(validCached);
            } catch {
                // Will hydrate from IndexedDB / cloud below
            }
            // Hydrate larger snippet caches safely from IndexedDB
            loadDraftIDB<HandwrittenSnippet[]>(key).then((idbItems) => {
                if (!isSubscribed || !Array.isArray(idbItems) || idbItems.length === 0) return;
                const validIdb = idbItems.filter((s: HandwrittenSnippet) => s.clinic_id === effectiveClinicId && (!s.doctor_id || !effectiveDoctorId || s.doctor_id === effectiveDoctorId));
                if (validIdb.length > 0) setSavedProtocols(validIdb);
            });
        }

        async function fetchSupabaseSnippets() {
            if (!effectiveClinicId) return;
            try {
                let query = supabase
                    .from('handwritten_protocols')
                    .select('*')
                    .eq('clinic_id', effectiveClinicId)
                    .order('created_at', { ascending: false });

                if (effectiveDoctorId) {
                    query = query.or(`doctor_id.eq.${effectiveDoctorId},doctor_id.is.null`);
                }

                const { data, error } = await query;
                if (!error && data && isSubscribed) {
                    const local: HandwrittenSnippet[] = (() => {
                        if (!key) return [];
                        try {
                            const raw = JSON.parse(localStorage.getItem(key) || '[]');
                            return Array.isArray(raw)
                                ? raw.filter((s: HandwrittenSnippet) => s.clinic_id === effectiveClinicId && (!s.doctor_id || !effectiveDoctorId || s.doctor_id === effectiveDoctorId))
                                : [];
                        } catch {
                            return [];
                        }
                    })();

                    const combinedMap = new Map<string, HandwrittenSnippet>();
                    data.forEach((row: any) => {
                        // Strict isolation: only include snippets explicitly for this clinic
                        if (row.clinic_id !== effectiveClinicId) return;
                        if (row.doctor_id && effectiveDoctorId && row.doctor_id !== effectiveDoctorId) return;

                        const itemKey = row.id || row.name;
                        combinedMap.set(itemKey, {
                            id: row.id,
                            name: row.name,
                            paths: row.raw_paths || [],
                            clinic_id: row.clinic_id,
                            doctor_id: row.doctor_id,
                            created_at: row.created_at
                        });
                    });

                    local.forEach((item) => {
                        // Strict isolation: never include snippet without matching clinic ID
                        if (item.clinic_id !== effectiveClinicId) return;
                        if (item.doctor_id && effectiveDoctorId && item.doctor_id !== effectiveDoctorId) return;

                        const itemKey = item.id || item.name;
                        if (!combinedMap.has(itemKey)) {
                            combinedMap.set(itemKey, item);
                        }
                    });

                    const merged = Array.from(combinedMap.values());
                    setSavedProtocols(merged);
                    persistSnippetsCache(key, merged);
                }
            } catch (err) {
                console.warn('Could not sync snippets from cloud:', err);
            }
        }
        fetchSupabaseSnippets();
        return () => { isSubscribed = false; };
    }, [effectiveClinicId, effectiveDoctorId]);



    // Normalized PathPoint & DrawnPath types hoisted to module scope above

    // Improved initialization: check if initialPaths is already structured as pages (array of arrays)
    const getInitialPages = () => {
        let initial: DrawnPath[][] = [[]];
        if (initialPages) {
            initial = initialPages;
        } else if (Array.isArray(initialPaths) && initialPaths.length > 0 && Array.isArray(initialPaths[0])) {
            initial = initialPaths as DrawnPath[][];
        } else if (Array.isArray(initialPaths)) {
            initial = [initialPaths] as DrawnPath[][];
        }
        // Sanitize: filter out any legacy ghost eraser paths
        return initial.map(page => (page || []).filter(p => !p.isEraser));
    };

    const distToSegmentSquared = (
        p: { x: number; y: number },
        v: { x: number; y: number },
        w: { x: number; y: number }
    ) => {
        const l2 = (v.x - w.x) ** 2 + (v.y - w.y) ** 2;
        if (l2 === 0) return (p.x - v.x) ** 2 + (p.y - v.y) ** 2;
        let t = ((p.x - v.x) * (w.x - v.x) + (p.y - v.y) * (w.y - v.y)) / l2;
        t = Math.max(0, Math.min(1, t));
        return (p.x - (v.x + t * (w.x - v.x))) ** 2 + (p.y - (v.y + t * (w.y - v.y))) ** 2;
    };

    const segmentsIntersect = (
        a: { x: number; y: number },
        b: { x: number; y: number },
        c: { x: number; y: number },
        d: { x: number; y: number }
    ) => {
        const ccw = (p1: { x: number; y: number }, p2: { x: number; y: number }, p3: { x: number; y: number }) =>
            (p3.y - p1.y) * (p2.x - p1.x) > (p2.y - p1.y) * (p3.x - p1.x);
        return ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d);
    };

    const MAX_HISTORY_STEPS = 40;
    const [pages, setPages] = useState<DrawnPath[][]>(getInitialPages());
    const [currentPageIndex, setCurrentPageIndex] = useState(0);
    const [history, setHistory] = useState<DrawnPath[][][]>([getInitialPages()]);
    const [historyStep, setHistoryStep] = useState(0);
    const historyRef = useRef<DrawnPath[][][]>(history);
    const historyStepRef = useRef(0);
    const latestPagesRef = useRef<DrawnPath[][]>(pages);
    const onPathsChangeRef = useRef(onPathsChange);
    const hasPendingFlushRef = useRef(false);
    const [draftSavedTick, setDraftSavedTick] = useState(0);

    useEffect(() => {
        latestPagesRef.current = pages;
    }, [pages]);

    useEffect(() => {
        onPathsChangeRef.current = onPathsChange;
    }, [onPathsChange]);

    const emitPathsChange = useCallback((updatedPages: DrawnPath[][]) => {
        latestPagesRef.current = updatedPages;
        hasPendingFlushRef.current = true;
        setDraftSavedTick(Date.now());
        if (onPathsChangeRef.current) {
            onPathsChangeRef.current(updatedPages);
            hasPendingFlushRef.current = false;
        }
    }, []);

    // Safety net: flush latest strokes on close OR accidental back-swipe/unmount
    const safeClose = useCallback(() => {
        if (hasPendingFlushRef.current && onPathsChangeRef.current) {
            try {
                onPathsChangeRef.current(latestPagesRef.current);
            } catch { /* ignore */ }
            hasPendingFlushRef.current = false;
        }
        onClose();
    }, [onClose]);

    useEffect(() => {
        return () => {
            if (hasPendingFlushRef.current && onPathsChangeRef.current) {
                try {
                    onPathsChangeRef.current(latestPagesRef.current);
                } catch { /* ignore */ }
            }
        };
    }, []);

    const pushHistory = useCallback((updatedPages: DrawnPath[][]) => {
        const sliced = historyRef.current.slice(0, historyStepRef.current + 1);
        const next = [...sliced, updatedPages];
        const trimmed = next.length > MAX_HISTORY_STEPS ? next.slice(next.length - MAX_HISTORY_STEPS) : next;
        historyRef.current = trimmed;
        historyStepRef.current = trimmed.length - 1;
        setHistory(trimmed);
        setHistoryStep(trimmed.length - 1);
    }, []);

    const isDrawingRef = useRef(false);
    const currentPathRef = useRef<any[]>([]); // Points with pressure
    const isDirtyRef = useRef(false);
    const staticNeedsRedrawRef = useRef(false);
    const requestRef = useRef<number>();
    const activePointerIdRef = useRef<number | null>(null);
    const lastPenTimestampRef = useRef<number>(0);

    // Pinch-to-zoom state
    const lastTouchDistanceRef = useRef<number | null>(null);

    // ── Fit canvas pixel dimensions
    const fitCanvas = useCallback(() => {
        const canvas = canvasRef.current;
        const container = containerRef.current;
        if (!canvas || !container) return;
        const targetWidth = 1240;
        const targetHeight = Math.floor(targetWidth * 1.414);

        if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
            canvas.width = targetWidth;
            canvas.height = targetHeight;
        }
    }, []);

    const renderPath = (ctx: CanvasRenderingContext2D, path: DrawnPath, canvasWidth: number, canvasHeight: number) => {
        if (!path || !Array.isArray(path.points) || path.points.length === 0) return;
        const points = path.points.filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
        if (points.length === 0) return;
        const { color, size, isEraser, isHighlighter, isLine, isCircle, isRect, isTriangle, isArrow, isHeart, brush, opacity } = path;

        const effectiveBrush: BrushId = isHighlighter ? 'marker' : brush || 'inkPen';
        const baseAlpha = opacity ?? 1;

        ctx.save();
        ctx.fillStyle = isEraser ? '#ffffff' : color;
        ctx.strokeStyle = isEraser ? '#ffffff' : color;
        ctx.globalCompositeOperation = isEraser ? 'destination-out' : 'source-over';
        if (isHighlighter || effectiveBrush === 'marker') {
            ctx.globalAlpha = 0.34 * baseAlpha;
        } else {
            ctx.globalAlpha = baseAlpha;
        }

        if ((isLine || isCircle || isRect || isTriangle || isArrow || isHeart) && points.length >= 2) {
            const p0 = points[0];
            const pLast = points[points.length - 1];
            const x1 = p0.x * canvasWidth;
            const y1 = p0.y * canvasHeight;
            const x2 = pLast.x * canvasWidth;
            const y2 = pLast.y * canvasHeight;
            ctx.beginPath();
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.lineWidth = Math.max(1.5, size * 2);
            if (isLine) {
                ctx.moveTo(x1, y1);
                ctx.lineTo(x2, y2);
            } else if (isArrow) {
                ctx.moveTo(x1, y1);
                ctx.lineTo(x2, y2);
                const angle = Math.atan2(y2 - y1, x2 - x1);
                const headLen = Math.max(10, size * 4.5);
                ctx.moveTo(x2, y2);
                ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
                ctx.moveTo(x2, y2);
                ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
            } else if (isTriangle && points.length >= 3) {
                ctx.moveTo(points[0].x * canvasWidth, points[0].y * canvasHeight);
                ctx.lineTo(points[1].x * canvasWidth, points[1].y * canvasHeight);
                ctx.lineTo(points[2].x * canvasWidth, points[2].y * canvasHeight);
                ctx.closePath();
            } else if (isHeart) {
                const lx = Math.min(x1, x2);
                const ty = Math.min(y1, y2);
                const w = Math.max(12, Math.abs(x2 - x1));
                const h = Math.max(12, Math.abs(y2 - y1));
                const topCenterY = ty + h * 0.28;
                ctx.moveTo(lx + w * 0.5, ty + h);
                ctx.bezierCurveTo(lx + w * 0.1, ty + h * 0.72, lx, ty + h * 0.42, lx, topCenterY);
                ctx.bezierCurveTo(lx, ty, lx + w * 0.5, ty, lx + w * 0.5, topCenterY);
                ctx.bezierCurveTo(lx + w * 0.5, ty, lx + w, ty, lx + w, topCenterY);
                ctx.bezierCurveTo(lx + w, ty + h * 0.42, lx + w * 0.9, ty + h * 0.72, lx + w * 0.5, ty + h);
                ctx.closePath();
            } else if (isCircle) {
                const cx = (x1 + x2) / 2;
                const cy = (y1 + y2) / 2;
                const rx = Math.max(2, Math.abs(x2 - x1) / 2);
                const ry = Math.max(2, Math.abs(y2 - y1) / 2);
                ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
            } else if (isRect) {
                ctx.roundRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1), 6);
            }
            ctx.stroke();
            ctx.restore();
            return;
        }

        // Textured stamp-based brushes (pencil, paint, airbrush)
        if (!isEraser && BRUSH_SPECS[effectiveBrush]?.stampBased) {
            const scaled = points.map((p) => ({
                x: p.x * canvasWidth,
                y: p.y * canvasHeight,
                pressure: p.pressure || 0.5,
                tiltX: p.tiltX,
                tiltY: p.tiltY,
                t: p.t,
            }));
            renderStampBrush(ctx, scaled, color, size, effectiveBrush, baseAlpha);
            ctx.restore();
            return;
        }

        const cacheKey = `${canvasWidth}x${canvasHeight}:${effectiveBrush}`;
        const cached = strokePathCache.get(path);
        if (cached && cached.key === cacheKey) {
            ctx.fill(cached.path2d);
            ctx.restore();
            return;
        }

        if (isEraser) {
            const stroke = getStroke(points.map(p => [p.x * canvasWidth, p.y * canvasHeight, p.pressure || 0.5]), {
                size: size * 5,
                thinning: 0,
                smoothing: 0.55,
                streamline: 0.55,
                simulatePressure: false,
            });
            if (stroke.length > 0) {
                const path2d = new Path2D();
                path2d.moveTo(stroke[0][0], stroke[0][1]);
                for (let i = 1; i < stroke.length; i++) path2d.lineTo(stroke[i][0], stroke[i][1]);
                path2d.closePath();
                strokePathCache.set(path, { key: cacheKey, path2d });
                ctx.fill(path2d);
            }
            ctx.restore();
            return;
        }

        const path2d = buildVectorBrushPath2D(
            points.map((p) => ({
                x: p.x * canvasWidth,
                y: p.y * canvasHeight,
                pressure: p.pressure || 0.5,
            })),
            size,
            effectiveBrush
        );
        if (!path2d) {
            ctx.restore();
            return;
        }
        strokePathCache.set(path, { key: cacheKey, path2d });
        ctx.fill(path2d);
        ctx.restore();
    };

    const redrawStatic = useCallback((pathsToRender: DrawnPath[]) => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        if (!staticCanvasRef.current) {
            staticCanvasRef.current = document.createElement('canvas');
        }

        const sc = staticCanvasRef.current;
        if (sc.width !== canvas.width || sc.height !== canvas.height) {
            sc.width = canvas.width;
            sc.height = canvas.height;
        }
        const sctx = sc.getContext('2d');
        if (!sctx) return;

        sctx.clearRect(0, 0, sc.width, sc.height);
        if (!Array.isArray(pathsToRender)) {
            isDirtyRef.current = true;
            return;
        }
        for (let i = 0; i < pathsToRender.length; i++) {
            try {
                renderPath(sctx, pathsToRender[i], sc.width, sc.height);
            } catch (err) {
                console.warn('[DigitalPrescription] Skipped malformed stroke at index', i, err);
            }
        }
        isDirtyRef.current = true;
    }, []);

    // NEW: Incremental Append (Zero-Latency)
    const appendToStatic = useCallback((path: DrawnPath) => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        if (!staticCanvasRef.current) {
            staticCanvasRef.current = document.createElement('canvas');
            staticCanvasRef.current.width = canvas.width;
            staticCanvasRef.current.height = canvas.height;
        }

        const sctx = staticCanvasRef.current.getContext('2d');
        if (!sctx) return;

        renderPath(sctx, path, staticCanvasRef.current.width, staticCanvasRef.current.height);
        isDirtyRef.current = true;
    }, []);

    const performEraseSegments = useCallback((segments: Array<{ from: PathPoint; to: PathPoint }>) => {
        if (segments.length === 0) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const width = canvas.width;
        const height = canvas.height;
        const radiusPx = (eraserSize * 5) / 2;

        const currentPaths = currentPagePathsRef.current;
        if (!currentPaths || currentPaths.length === 0) return;

        // Precompute pixel segments & batch bounding box once
        let minEx = Infinity;
        let maxEx = -Infinity;
        let minEy = Infinity;
        let maxEy = -Infinity;
        const pxSegments = segments.map(seg => {
            const fx = seg.from.x * width;
            const fy = seg.from.y * height;
            const tx = seg.to.x * width;
            const ty = seg.to.y * height;
            if (fx < minEx) minEx = fx;
            if (tx < minEx) minEx = tx;
            if (fx > maxEx) maxEx = fx;
            if (tx > maxEx) maxEx = tx;
            if (fy < minEy) minEy = fy;
            if (ty < minEy) minEy = ty;
            if (fy > maxEy) maxEy = fy;
            if (ty > maxEy) maxEy = ty;
            return { from: { x: fx, y: fy }, to: { x: tx, y: ty } };
        });
        minEx -= radiusPx;
        maxEx += radiusPx;
        minEy -= radiusPx;
        maxEy += radiusPx;

        let hasChange = false;
        const nextPaths: DrawnPath[] = [];

        for (let pIdx = 0; pIdx < currentPaths.length; pIdx++) {
            const path = currentPaths[pIdx];
            if (path.isEraser) {
                hasChange = true;
                continue;
            }

            const pts = path.points;
            if (!pts || pts.length === 0) {
                hasChange = true;
                continue;
            }

            const bbox = getPathNormalizedBBox(path);
            const strokeR = (path.size || 2) * 2;
            const sMinX = bbox.minX * width - strokeR;
            const sMaxX = bbox.maxX * width + strokeR;
            const sMinY = bbox.minY * height - strokeR;
            const sMaxY = bbox.maxY * height + strokeR;

            if (maxEx < sMinX || minEx > sMaxX || maxEy < sMinY || minEy > sMaxY) {
                nextPaths.push(path);
                continue;
            }

            const rThresholdSq = (radiusPx + strokeR) ** 2;
            const hitIndices = new Set<number>();

            for (let s = 0; s < pxSegments.length; s++) {
                const { from: fromPx, to: toPx } = pxSegments[s];
                let prevPt = { x: pts[0].x * width, y: pts[0].y * height };
                if (distToSegmentSquared(prevPt, fromPx, toPx) <= rThresholdSq) {
                    hitIndices.add(0);
                }
                for (let i = 1; i < pts.length; i++) {
                    const curPt = { x: pts[i].x * width, y: pts[i].y * height };
                    if (distToSegmentSquared(curPt, fromPx, toPx) <= rThresholdSq) {
                        hitIndices.add(i);
                    }
                    if (segmentsIntersect(prevPt, curPt, fromPx, toPx)) {
                        hitIndices.add(i - 1);
                        hitIndices.add(i);
                    }
                    prevPt = curPt;
                }
            }

            if (hitIndices.size === 0) {
                nextPaths.push(path);
                continue;
            }

            hasChange = true;

            if (eraserMode === 'stroke') {
                continue;
            }

            let currentCluster: PathPoint[] = [];
            for (let i = 0; i < pts.length; i++) {
                if (!hitIndices.has(i)) {
                    currentCluster.push(pts[i]);
                } else {
                    if (currentCluster.length >= 2) {
                        nextPaths.push({
                            ...path,
                            points: currentCluster
                        });
                    }
                    currentCluster = [];
                }
            }
            if (currentCluster.length >= 2) {
                nextPaths.push({
                    ...path,
                    points: currentCluster
                });
            }
        }

        if (hasChange) {
            currentPagePathsRef.current = nextPaths;
            eraserModifiedRef.current = true;
            // Defer static canvas redraw to at most once per animation frame
            staticNeedsRedrawRef.current = true;
            isDirtyRef.current = true;
        }
    }, [eraserSize, eraserMode]);

    const redrawPage = useCallback(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // Draw static layer
        if (staticCanvasRef.current) {
            ctx.drawImage(staticCanvasRef.current, 0, 0);
        }

        // Draw current path in progress
        if (isDrawingRef.current && currentPathRef.current.length > 0) {
            if (toolMode === 'lasso') {
                ctx.strokeStyle = '#3b82f6';
                ctx.lineWidth = 2;
                ctx.setLineDash([5, 5]);
                ctx.lineDashOffset = -dashOffsetRef.current;
                ctx.beginPath();
                ctx.moveTo(currentPathRef.current[0].x * canvas.width, currentPathRef.current[0].y * canvas.height);
                for(let i=1; i<currentPathRef.current.length; i++) {
                    ctx.lineTo(currentPathRef.current[i].x * canvas.width, currentPathRef.current[i].y * canvas.height);
                }
                ctx.stroke();
                ctx.setLineDash([]);
                ctx.lineDashOffset = 0;
            } else if (toolMode === 'pen' || toolMode === 'highlighter' || toolMode === 'line' || toolMode === 'circle' || toolMode === 'rect') {
                renderPath(ctx, {
                    points: currentPathRef.current,
                    color: penColor,
                    size: penSize * 0.25,
                    isEraser: false,
                    isHighlighter: toolMode === 'highlighter',
                    isLine: toolMode === 'line',
                    isCircle: toolMode === 'circle',
                    isRect: toolMode === 'rect',
                    brush: activeBrush,
                    opacity: penOpacity,
                }, canvas.width, canvas.height);
            }
        }
        
        // Draw selection highlight and dragged/resized paths
        if (selectedPathIndices.length > 0) {
            // Draw dragged paths
            if (isDraggingSelection) {
               ctx.clearRect(0,0, canvas.width, canvas.height);
               if (staticCanvasRef.current) ctx.drawImage(staticCanvasRef.current, 0, 0);
               
               // Re-clear selected original paths by using globalCompositeOperation
               ctx.globalCompositeOperation = 'destination-out';
               selectedPathIndices.forEach(idx => {
                   const path = pages[currentPageIndex]?.[idx];
                   if(path && !path.isEraser) renderPath(ctx, {...path, isEraser: false, size: path.size + 2}, canvas.width, canvas.height);
               });
               ctx.globalCompositeOperation = 'source-over';
               
               // Draw them at offset
               selectedPathIndices.forEach(idx => {
                   const path = pages[currentPageIndex]?.[idx];
                   if(path && !path.isEraser) {
                       const offsetPath = {
                           ...path,
                           points: path.points.map(p => ({x: p.x + dragOffset.x, y: p.y + dragOffset.y}))
                       };
                       renderPath(ctx, offsetPath, canvas.width, canvas.height);
                   }
               });
            } else if (isResizingSelection) {
               ctx.clearRect(0,0, canvas.width, canvas.height);
               if (staticCanvasRef.current) ctx.drawImage(staticCanvasRef.current, 0, 0);
               
               // Re-clear selected original paths
               ctx.globalCompositeOperation = 'destination-out';
               selectedPathIndices.forEach(idx => {
                   const path = pages[currentPageIndex]?.[idx];
                   if(path && !path.isEraser) renderPath(ctx, {...path, isEraser: false, size: path.size + 2}, canvas.width, canvas.height);
               });
               ctx.globalCompositeOperation = 'source-over';

               // Get anchor (top-left of bounds)
               const { minX, minY } = resizeBoundsRef.current;
               
               // Draw them scaled
               selectedPathIndices.forEach(idx => {
                   const path = pages[currentPageIndex]?.[idx];
                   if(path && !path.isEraser) {
                       const scaledPath = {
                           ...path,
                           points: path.points.map(p => ({
                               ...p,
                               x: minX + (p.x - minX) * scaleFactor,
                               y: minY + (p.y - minY) * scaleFactor
                           }))
                       };
                       renderPath(ctx, scaledPath, canvas.width, canvas.height);
                   }
               });
            }
            
            // Draw Bounding Box
            let minX=1, minY=1, maxX=0, maxY=0;
            let hasPoints = false;
            selectedPathIndices.forEach(idx => {
               const path = pages[currentPageIndex]?.[idx];
               if(path) {
                   path.points.forEach(p => {
                       const x = p.x;
                       const y = p.y;
                       if(!hasPoints) { minX=x; maxX=x; minY=y; maxY=y; hasPoints=true; }
                       if(x < minX) minX = x;
                       if(x > maxX) maxX = x;
                       if(y < minY) minY = y;
                       if(y > maxY) maxY = y;
                   });
               }
            });

            if (hasPoints) {
                // Apply offsets/scale for display
                let displayMinX = minX;
                let displayMinY = minY;
                let displayMaxX = maxX;
                let displayMaxY = maxY;

                if (isDraggingSelection) {
                    displayMinX += dragOffset.x;
                    displayMinY += dragOffset.y;
                    displayMaxX += dragOffset.x;
                    displayMaxY += dragOffset.y;
                } else if (isResizingSelection) {
                    displayMaxX = minX + (maxX - minX) * scaleFactor;
                    displayMaxY = minY + (maxY - minY) * scaleFactor;
                }

                const rectLeft = displayMinX * canvas.width - 5;
                const rectTop = displayMinY * canvas.height - 5;
                const rectWidth = (displayMaxX - displayMinX) * canvas.width + 10;
                const rectHeight = (displayMaxY - displayMinY) * canvas.height + 10;

                ctx.strokeStyle = '#ec4899'; // pink
                ctx.lineWidth = 2;
                ctx.setLineDash([6, 4]);
                ctx.lineDashOffset = -dashOffsetRef.current;
                ctx.strokeRect(rectLeft, rectTop, rectWidth, rectHeight);
                ctx.setLineDash([]);
                ctx.lineDashOffset = 0;

                // Draw resize handle (circle) at bottom-right corner
                const handleX = rectLeft + rectWidth;
                const handleY = rectTop + rectHeight;
                ctx.fillStyle = '#ec4899';
                ctx.beginPath();
                ctx.arc(handleX, handleY, 8, 0, 2 * Math.PI);
                ctx.fill();
                ctx.strokeStyle = '#ffffff';
                ctx.lineWidth = 2;
                ctx.stroke();
            }
        }

        ctx.globalCompositeOperation = 'source-over';
        isDirtyRef.current = false;
    }, [penColor, penSize, penOpacity, activeBrush, isEraser, toolMode, selectedPathIndices, isDraggingSelection, dragOffset, isResizingSelection, scaleFactor, pages, currentPageIndex]);

    useEffect(() => {
        if (toolMode !== 'eraser' && eraserCursorRef.current) {
            eraserCursorRef.current.style.display = 'none';
        }
    }, [toolMode]);

    // ── Animation Loop
    const animate = useCallback((time: number) => {
        if (staticNeedsRedrawRef.current) {
            staticNeedsRedrawRef.current = false;
            if (currentPagePathsRef.current) {
                redrawStatic(currentPagePathsRef.current);
            }
        }
        if (selectedPathIndices.length > 0 || (isDrawingRef.current && toolMode === 'lasso')) {
            dashOffsetRef.current = (dashOffsetRef.current + 0.3) % 10;
            isDirtyRef.current = true;
        }
        if (isDirtyRef.current) {
            redrawPage();
        }
        requestRef.current = requestAnimationFrame(animate);
    }, [redrawStatic, redrawPage, selectedPathIndices, toolMode]);

    useEffect(() => {
        requestRef.current = requestAnimationFrame(animate);
        return () => {
            if (requestRef.current) cancelAnimationFrame(requestRef.current);
        };
    }, [animate]);

    useEffect(() => {
        if (!mounted) return;
        fitCanvas();
        redrawStatic(pages[currentPageIndex] || []);
        redrawPage();
    }, [mounted, currentPageIndex, isEnlarged, fitCanvas, redrawStatic, redrawPage]);

    // ── Gesture State (Live GPU ref avoids per-frame React re-renders for locked 60/120fps 1-finger pan & pinch)
    const [canvasTransform, setCanvasTransform] = useState({ x: 0, y: 0, scale: 1 });
    const transformRef = useRef({ x: 0, y: 0, scale: 1 });
    const transformRafRef = useRef<number | null>(null);
    const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

    const applyGpuTransform = useCallback((next: { x: number; y: number; scale: number }, animate = false) => {
        transformRef.current = next;
        if (transformRafRef.current) {
            cancelAnimationFrame(transformRafRef.current);
            transformRafRef.current = null;
        }
        if (containerRef.current) {
            containerRef.current.style.transition = animate
                ? 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)'
                : 'none';
            containerRef.current.style.transform = `translate3d(${next.x}px, ${next.y}px, 0) scale(${next.scale})`;
        }
    }, []);

    useEffect(() => {
        return () => {
            if (transformRafRef.current) cancelAnimationFrame(transformRafRef.current);
        };
    }, []);

    // Dynamic palm rejection helper (only blocks wide resting palms >85px & active stylus strokes, keeping 1-finger pan free)
    const isLikelyPalmTouch = useCallback((e: any): boolean => {
        if (!e || e.pointerType !== 'touch') return false;
        const w = Number(e.width || 0);
        const h = Number(e.height || 0);
        // Normal human fingertips report ~25-65px; only true resting palms exceed 85px
        if (w > 85 || h > 85) return true;
        // Suppress accidental palm touch during active stylus stroke or tiny 120ms lift bounce
        if (isDrawingRef.current) return true;
        if (performance.now() - lastPenTimestampRef.current < 120) return true;
        return false;
    }, []);

    // Bind gestures (touch/finger only — pen draws, fingers pan smoothly with 1 or 2 fingers)
    useGesture(
        {
            onDrag: ({ delta: [dx, dy], event, touches, first, last, pinching, velocity: [vx, vy], direction: [dirX, dirY] }) => {
                const pe = event as any;
                if (pe?.pointerType === 'pen' || pe?.pointerType === 'mouse') return;
                if (isDrawingRef.current || isDraggingSelection || isResizingSelection) return;
                // Only reject giant resting palms (>85px), never normal 1-finger drags
                if (!last && touches <= 1 && isLikelyPalmTouch(pe)) return;

                if (first && containerRef.current) {
                    containerRef.current.style.transition = 'none';
                }

                let nextX = transformRef.current.x + dx;
                let nextY = transformRef.current.y + dy;

                if (last && !pinching) {
                    // Subtle Apple-Notes momentum glide on flick release (short slow moves stop immediately)
                    const speed = Math.hypot(vx, vy);
                    if (speed > 0.14) {
                        const boostX = Math.max(-75, Math.min(75, vx * dirX * 55));
                        const boostY = Math.max(-75, Math.min(75, vy * dirY * 55));
                        nextX += boostX;
                        nextY += boostY;
                        const next = { ...transformRef.current, x: nextX, y: nextY };
                        applyGpuTransform(next, true);
                        setCanvasTransform(next);
                        return;
                    }
                    const next = { ...transformRef.current, x: nextX, y: nextY };
                    applyGpuTransform(next, false);
                    setCanvasTransform(next);
                    return;
                }

                const next = { ...transformRef.current, x: nextX, y: nextY };
                applyGpuTransform(next, false);
            },
            onPinch: ({ offset: [d], event, last }) => {
                const pe = event as any;
                if (pe?.pointerType === 'pen' || pe?.pointerType === 'mouse') return;
                // Prevent palm + cheap stylus tip from triggering accidental zoom while writing
                if (isDrawingRef.current) return;
                if (performance.now() - lastPenTimestampRef.current < 160) return;
                const clampedScale = Math.max(0.5, Math.min(4, d));
                const next = { ...transformRef.current, scale: clampedScale };
                applyGpuTransform(next, false);
                if (last) {
                    setCanvasTransform(next);
                }
            },
        },
        {
            target: containerRef,
            drag: {
                threshold: 0,
                filterTaps: false,
            },
            pinch: {
                from: () => [transformRef.current.scale, 0],
            },
        }
    );

    // ── Global gesture/selection suppression (WebKit / iPad Chrome)
    useEffect(() => {
        const prevent = (e: Event) => e.preventDefault();
        // Suppress native touchmove only during active pen drawing so 1-finger touch pan moves smoothly
        const preventTouch = (e: TouchEvent) => {
            if (isDrawingRef.current) {
                e.preventDefault();
            }
        };
        document.addEventListener('gesturestart', prevent, { passive: false });
        document.addEventListener('gesturechange', prevent, { passive: false });
        document.addEventListener('gestureend', prevent, { passive: false });
        document.addEventListener('touchmove', preventTouch, { passive: false });
        return () => {
            document.removeEventListener('gesturestart', prevent);
            document.removeEventListener('gesturechange', prevent);
            document.removeEventListener('gestureend', prevent);
            document.removeEventListener('touchmove', preventTouch);
        };
    }, []);

    // ── Writing Restriction Check (Only first page has bounds)
    const isInWritingArea = (pos: { x: number, y: number }) => {
        return true; // Doctors can now draw everywhere (strike out vitals, etc.)
    };

    const getCanvasPos = (clientX: number, clientY: number) => {
        const canvas = canvasRef.current;
        if (!canvas) return { x: 0, y: 0 };
        const rect = canvas.getBoundingClientRect();
        return {
            x: (clientX - rect.left) / rect.width,
            y: (clientY - rect.top) / rect.height,
        };
    };

    const onPointerDown = (e: React.PointerEvent) => {
        e.preventDefault();

        if (e.pointerType === 'pen') {
            lastPenTimestampRef.current = performance.now();
        }

        // Strict Palm Rejection: Allow Stylus/Pen or Mouse for drawing; block touch & palm contacts.
        if (e.pointerType === 'touch' && (toolMode !== 'select' || isLikelyPalmTouch(e))) return;

        if (toolMode === 'eraser' && eraserCursorRef.current) {
            eraserCursorRef.current.style.display = 'block';
        }

        const pos = getCanvasPos(e.clientX, e.clientY);
        
        // Handle bounding box clicks for dragging/resizing or clearing selection
        let isInsideBoundingBox = false;
        if (toolMode === 'select' && selectedPathIndices.length > 0) {
            let minX=1, minY=1, maxX=0, maxY=0;
            let hasPoints = false;
            selectedPathIndices.forEach(idx => {
               const path = pages[currentPageIndex]?.[idx];
               if(path) {
                   path.points.forEach(p => {
                       const x = p.x;
                       const y = p.y;
                       if(!hasPoints) { minX=x; maxX=x; minY=y; maxY=y; hasPoints=true; }
                       if(x < minX) minX = x;
                       if(x > maxX) maxX = x;
                       if(y < minY) minY = y;
                       if(y > maxY) maxY = y;
                   });
               }
            });

            if (hasPoints) {
                const canvas = canvasRef.current;
                if (canvas) {
                    const rectLeft = minX * canvas.width - 5;
                    const rectTop = minY * canvas.height - 5;
                    const rectWidth = (maxX - minX) * canvas.width + 10;
                    const rectHeight = (maxY - minY) * canvas.height + 10;

                    const canvasPos = getCanvasPos(e.clientX, e.clientY);
                    const clickX = canvasPos.x * canvas.width;
                    const clickY = canvasPos.y * canvas.height;

                    // Check if clicked the resize handle first
                    const handleX = rectLeft + rectWidth;
                    const handleY = rectTop + rectHeight;
                    const distToHandle = Math.hypot(clickX - handleX, clickY - handleY);
                    if (distToHandle < 20) {
                        setIsResizingSelection(true);
                        setResizeStartPos(canvasPos);
                        resizeBoundsRef.current = { minX, minY, maxX, maxY };
                        isDrawingRef.current = false;
                        return;
                    }

                    // Check if clicked inside the bounding box
                    if (clickX >= rectLeft && clickX <= rectLeft + rectWidth &&
                        clickY >= rectTop && clickY <= rectTop + rectHeight) {
                        isInsideBoundingBox = true;
                    }
                }
            }
        }

        if (toolMode === 'select' && selectedPathIndices.length > 0) {
            if (isInsideBoundingBox) {
                setDragStartPos(pos);
                setIsDraggingSelection(true);
                isDrawingRef.current = false;
                return;
            } else {
                // Clicked outside selection: clear selection.
                // If it is pen, switch back to lasso and start drawing immediately.
                // If it is touch/finger, just clear selection, reset to pen and return (don't draw lasso).
                setSelectedPathIndices([]);
                if (e.pointerType === 'pen') {
                    setToolMode('lasso');
                } else {
                    setToolMode('pen');
                    isDrawingRef.current = false;
                    return;
                }
            }
        }

        // If another pen stroke is already active, ignore
        if (isDrawingRef.current) return;
        if (!isInWritingArea(pos)) return;

        // Apple Pencil / S-Pen barrel secondary button toggles Pen <-> Eraser
        if (e.pointerType === 'pen' && e.button === 2) {
            setToolMode((prev) => (prev === 'eraser' ? (activeBrush === 'marker' ? 'highlighter' : 'pen') : 'eraser'));
            return;
        }

        // Capture all future events for this pointer (critical for iPad Chrome)
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        activePointerIdRef.current = e.pointerId;

        isDrawingRef.current = true;
        if (hoverCursorRef.current) hoverCursorRef.current.style.display = 'none';
        tempEraserTipRef.current = e.pointerType === 'pen' && ((e.buttons & 32) !== 0 || e.button === 5);

        if (toolMode === 'eraser' || tempEraserTipRef.current) {
            currentPagePathsRef.current = [...(pages[currentPageIndex] || [])];
            lastEraserPosRef.current = pos;
            eraserModifiedRef.current = false;
            performEraseSegments([{ from: pos, to: pos }]);
            return;
        }

        const startPoint = computePointMetrics({
            x: pos.x,
            y: pos.y,
            rawPressure: e.pressure ?? 0.5,
            tiltX: e.tiltX,
            tiltY: e.tiltY,
            timestamp: e.timeStamp || performance.now(),
            curve: pressureCurve,
            stabilisation,
        });
        currentPathRef.current = [startPoint];
        isDirtyRef.current = true;
    };

    const onPointerMove = (e: React.PointerEvent) => {
        e.preventDefault();

        if (e.pointerType === 'pen') {
            lastPenTimestampRef.current = performance.now();
        }

        // Strict palm rejection: Only track the active pen or mouse (and block palms in select mode)
        if (e.pointerType === 'touch' && (toolMode !== 'select' || isLikelyPalmTouch(e))) return;
        
        if (eraserCursorRef.current) {
            if (toolMode === 'eraser') {
                const canvas = canvasRef.current;
                let sizeOnScreen = eraserSize * 5;
                if (canvas) {
                    const rect = canvas.getBoundingClientRect();
                    const scaleX = rect.width / canvas.width;
                    sizeOnScreen = eraserSize * 5 * scaleX;
                }
                eraserCursorRef.current.style.width = `${sizeOnScreen}px`;
                eraserCursorRef.current.style.height = `${sizeOnScreen}px`;
                eraserCursorRef.current.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0) translate(-50%, -50%)`;
                eraserCursorRef.current.style.display = 'block';
            } else {
                eraserCursorRef.current.style.display = 'none';
            }
        }
        const pos = getCanvasPos(e.clientX, e.clientY);
        
        if (toolMode === 'select' && isResizingSelection) {
            const { minX, maxX } = resizeBoundsRef.current;
            const startWidth = maxX - minX;
            const dx = pos.x - resizeStartPos.x;
            const newWidth = startWidth + dx;
            const scale = startWidth > 0 ? Math.max(0.1, newWidth / startWidth) : 1;
            setScaleFactor(scale);
            isDirtyRef.current = true;
            return;
        }

        if (toolMode === 'select' && isDraggingSelection) {
            setDragOffset({
                x: pos.x - dragStartPos.x,
                y: pos.y - dragStartPos.y
            });
            isDirtyRef.current = true;
            return;
        }

        // Apple Pencil Hover / S-Pen Air View preview when hovering (not drawing)
        if (hoverCursorRef.current) {
            if (e.pointerType === 'pen' && !isDrawingRef.current && toolMode !== 'eraser' && toolMode !== 'select') {
                const sz = Math.max(6, Math.min(28, penSize * 1.4));
                hoverCursorRef.current.style.width = `${sz}px`;
                hoverCursorRef.current.style.height = `${sz}px`;
                hoverCursorRef.current.style.borderColor = penColor;
                hoverCursorRef.current.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0) translate(-50%, -50%)`;
                hoverCursorRef.current.style.display = 'block';
            } else {
                hoverCursorRef.current.style.display = 'none';
            }
        }

        if (!isDrawingRef.current) return;
        if (e.pointerId !== activePointerIdRef.current) return;

        // Keep toolbar GPU-stable while writing (changing opacity over a 60fps blurred canvas causes flickering on iPad)

        if (toolMode === 'eraser' || tempEraserTipRef.current) {
            const coalescedEvents = (e.nativeEvent as any).getCoalescedEvents
                ? (e.nativeEvent as any).getCoalescedEvents()
                : [e.nativeEvent];

            const segments: Array<{ from: PathPoint; to: PathPoint }> = [];
            for (const ce of coalescedEvents) {
                const cPos = getCanvasPos(ce.clientX, ce.clientY);
                if (lastEraserPosRef.current) {
                    segments.push({ from: lastEraserPosRef.current, to: cPos });
                }
                lastEraserPosRef.current = cPos;
            }
            if (segments.length > 0) {
                performEraseSegments(segments);
            }
            return;
        }

        if (toolMode === 'line' || toolMode === 'circle' || toolMode === 'rect') {
            const cPos = getCanvasPos(e.clientX, e.clientY);
            if (currentPathRef.current.length === 0) {
                currentPathRef.current = [{ ...cPos, pressure: 0.5 }];
            } else {
                currentPathRef.current = [currentPathRef.current[0], { ...cPos, pressure: 0.5 }];
            }
            isDirtyRef.current = true;
            return;
        }

        // Process all coalesced (high-frequency) events for smooth strokes
        const coalescedEvents = (e.nativeEvent as any).getCoalescedEvents
            ? (e.nativeEvent as any).getCoalescedEvents()
            : [e.nativeEvent];

        for (const ce of coalescedEvents) {
            const cPos = getCanvasPos(ce.clientX, ce.clientY);
            const prevPt = currentPathRef.current[currentPathRef.current.length - 1];
            const accepted = computePointMetrics({
                x: cPos.x,
                y: cPos.y,
                rawPressure: ce.pressure ?? 0.5,
                tiltX: ce.tiltX,
                tiltY: ce.tiltY,
                timestamp: ce.timeStamp || performance.now(),
                prevPoint: prevPt,
                curve: pressureCurve,
                stabilisation,
            });
            currentPathRef.current.push(accepted);
        }
        isDirtyRef.current = true;
    };

    const handlePointerMoveGlobal = (e: React.PointerEvent) => {
        // No longer tracking global moves to prevent state churn and gesture interference
    };

    // Shared commit logic for pointerup / pointercancel / pointerleave
    const commitStroke = (e?: React.PointerEvent) => {
        if (e && e.pointerType === 'pen') {
            lastPenTimestampRef.current = performance.now();
        }
        if (e && e.pointerType === 'touch' && toolMode !== 'select') return;
        if (e && activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) return;

        if (toolMode === 'select' && isResizingSelection) {
            setIsResizingSelection(false);
            if (scaleFactor !== 1) {
                const { minX, minY } = resizeBoundsRef.current;
                const updatedPages = [...pages];
                const page = [...updatedPages[currentPageIndex]];
                selectedPathIndices.forEach(idx => {
                    if (page[idx]) {
                        page[idx] = {
                            ...page[idx],
                            points: page[idx].points.map((p) => ({
                                ...p,
                                x: minX + (p.x - minX) * scaleFactor,
                                y: minY + (p.y - minY) * scaleFactor
                            }))
                        };
                    }
                });
                updatedPages[currentPageIndex] = page;
                setPages(updatedPages);
                pushHistory(updatedPages);

                if (onPathsChange) onPathsChange(updatedPages);
                redrawStatic(page);
            }
            setScaleFactor(1);
            isDirtyRef.current = true;
            return;
        }

        if (toolMode === 'select' && isDraggingSelection) {
            setIsDraggingSelection(false);
            if (dragOffset.x !== 0 || dragOffset.y !== 0) {
                const updatedPages = [...pages];
                const page = [...updatedPages[currentPageIndex]];
                selectedPathIndices.forEach(idx => {
                    page[idx] = {
                        ...page[idx],
                        points: page[idx].points.map((p) => ({
                            ...p,
                            x: p.x + dragOffset.x,
                            y: p.y + dragOffset.y
                        }))
                    };
                });
                updatedPages[currentPageIndex] = page;
                setPages(updatedPages);
                pushHistory(updatedPages);

                if (onPathsChange) onPathsChange(updatedPages);
                redrawStatic(page);
            }
            setDragOffset({x: 0, y: 0});
            isDirtyRef.current = true;
            return;
        }

        const wasDrawing = isDrawingRef.current;
        isDrawingRef.current = false;
        activePointerIdRef.current = null;
        if (toolbarRef.current) toolbarRef.current.style.opacity = '1';
        const usedEraserTip = tempEraserTipRef.current;
        tempEraserTipRef.current = false;

        if (toolMode === 'eraser' || usedEraserTip) {
            lastEraserPosRef.current = null;
            if (staticNeedsRedrawRef.current && currentPagePathsRef.current) {
                staticNeedsRedrawRef.current = false;
                redrawStatic(currentPagePathsRef.current);
            }
            if (wasDrawing && eraserModifiedRef.current && currentPagePathsRef.current) {
                const updatedPages = [...pages];
                updatedPages[currentPageIndex] = currentPagePathsRef.current;
                setPages(updatedPages);
                pushHistory(updatedPages);

                if (onPathsChange) {
                    emitPathsChange(updatedPages);
                }
                eraserModifiedRef.current = false;
            }
            currentPathRef.current = [];
            isDirtyRef.current = true;
            return;
        }

        if (wasDrawing && currentPathRef.current.length > 0) {
            if (toolMode === 'lasso') {
                const poly = currentPathRef.current.map(p => [p.x, p.y]);
                if (poly.length > 2) {
                    const newSelected: number[] = [];
                    (pages[currentPageIndex] || []).forEach((path, idx) => {
                        if (path.isEraser) return;
                        const isInside = path.points.some(p => polygonContains(poly, [p.x, p.y]));
                        if (isInside) newSelected.push(idx);
                    });
                    setSelectedPathIndices(newSelected);
                    if (newSelected.length > 0) setToolMode('select');
                }
            } else if (toolMode === 'pen' || toolMode === 'highlighter' || toolMode === 'line' || toolMode === 'circle' || toolMode === 'rect') {
                // Scribble-to-Erase (Apple Notes scratch-to-delete): rapid zigzag erases touched strokes
                if ((toolMode === 'pen' || toolMode === 'highlighter') && isScribbleEraseGesture(currentPathRef.current)) {
                    currentPagePathsRef.current = [...(pages[currentPageIndex] || [])];
                    eraserModifiedRef.current = false;
                    const segs: Array<{ from: PathPoint; to: PathPoint }> = [];
                    for (let i = 1; i < currentPathRef.current.length; i++) {
                        segs.push({ from: currentPathRef.current[i - 1], to: currentPathRef.current[i] });
                    }
                    performEraseSegments(segs);
                    if (eraserModifiedRef.current && currentPagePathsRef.current) {
                        const updatedPages = [...pages];
                        updatedPages[currentPageIndex] = currentPagePathsRef.current;
                        setPages(updatedPages);
                        pushHistory(updatedPages);
                        emitPathsChange(updatedPages);
                        redrawStatic(currentPagePathsRef.current);
                        eraserModifiedRef.current = false;
                        currentPathRef.current = [];
                        isDirtyRef.current = true;
                        return;
                    }
                }

                const newPath: DrawnPath = {
                    points: [...currentPathRef.current],
                    color: penColor,
                    size: penSize * 0.25,
                    isEraser: false,
                    isHighlighter: toolMode === 'highlighter',
                    isLine: toolMode === 'line',
                    isCircle: toolMode === 'circle',
                    isRect: toolMode === 'rect',
                    brush: activeBrush,
                    opacity: penOpacity,
                };
                setRecentColors((prev) => (prev[0] === penColor ? prev : [penColor, ...prev.filter((c) => c !== penColor)].slice(0, 6)));
                const updatedPages = [...pages];
                updatedPages[currentPageIndex] = [...(updatedPages[currentPageIndex] || []), newPath];

                appendToStatic(newPath);
                setPages(updatedPages);
                pushHistory(updatedPages);

                emitPathsChange(updatedPages);
            }
        }

        currentPathRef.current = [];
        lastTouchDistanceRef.current = null;
        isDirtyRef.current = true;
    };

    const triggerSaveSnippetModal = (target: 'selection' | 'current_page') => {
        const paths = target === 'selection' 
            ? selectedPathIndices.map(idx => pages[currentPageIndex]?.[idx]).filter(Boolean)
            : (pages[currentPageIndex] || []);

        if (!paths || paths.length === 0) {
            toast.error('No handwriting found to save as a snippet.');
            return;
        }

        setSnippetSaveTarget(target);
        setSnippetNameInput('');
        setIsSaveSnippetModalOpen(true);
    };

    const confirmSaveSnippet = async () => {
        const name = snippetNameInput.trim();
        if (!name) {
            toast.error('Please enter a snippet name');
            return;
        }

        const pathsToSave = snippetSaveTarget === 'selection'
            ? selectedPathIndices.map(idx => pages[currentPageIndex]?.[idx]).filter(Boolean)
            : (pages[currentPageIndex] || []);

        if (!pathsToSave || pathsToSave.length === 0) {
            toast.error('No handwriting found to save in snippet');
            return;
        }

        if (!effectiveClinicId) {
            toast.error('Clinic information is missing. Cannot save snippet without clinic scope.');
            return;
        }

        setIsSavingSnippet(true);
        try {
            // Deep clone paths so future canvas modifications don't mutate saved snippets
            const clonedPaths = JSON.parse(JSON.stringify(pathsToSave));

            const newSnippet: HandwrittenSnippet = {
                id: (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : undefined,
                name,
                paths: clonedPaths,
                clinic_id: effectiveClinicId,
                doctor_id: effectiveDoctorId || null,
                created_at: new Date().toISOString()
            };

            const updated = [newSnippet, ...savedProtocols.filter(p => p.name.toLowerCase() !== name.toLowerCase())];
            setSavedProtocols(updated);
            const key = getStorageKey(effectiveClinicId, effectiveDoctorId);
            const savedLocally = await persistSnippetsCache(key, updated);

            // Cloud sync to Supabase table handwritten_protocols strictly with clinic_id
            let savedCloud = false;
            if (effectiveClinicId) {
                try {
                    const { data, error } = await supabase.from('handwritten_protocols').insert({
                        name: newSnippet.name,
                        clinic_id: effectiveClinicId,
                        doctor_id: effectiveDoctorId || null,
                        raw_paths: newSnippet.paths
                    }).select().maybeSingle();

                    if (!error && data?.id) {
                        savedCloud = true;
                        newSnippet.id = data.id;
                        const withId = updated.map(p => p.name === name ? { ...p, id: data.id } : p);
                        setSavedProtocols(withId);
                        await persistSnippetsCache(key, withId);
                    } else if (error) {
                        console.warn('Snippet cloud insert error:', error);
                    }
                } catch (cloudErr) {
                    console.warn('Snippet cloud sync error:', cloudErr);
                }
            }

            if (savedLocally && savedCloud) {
                toast.success(`Snippet "${name}" saved!`);
            } else if (savedLocally) {
                toast.warning(`Snippet "${name}" saved locally, but cloud sync failed.`);
            } else if (savedCloud) {
                toast.success(`Snippet "${name}" saved to cloud.`);
            } else {
                toast.error(`Could not save snippet "${name}". Please try again.`);
                return;
            }

            setIsSaveSnippetModalOpen(false);
            setSnippetNameInput('');

            if (toolMode === 'select') {
                setToolMode('pen');
                setSelectedPathIndices([]);
            }
        } catch (err: any) {
            console.error('Error saving snippet:', err);
            toast.error(`Could not save snippet: ${err?.message || 'Unexpected error'}`);
        } finally {
            setIsSavingSnippet(false);
        }
    };

    const handleDeleteSnippet = async (index: number, snippet: HandwrittenSnippet) => {
        const updated = savedProtocols.filter((_, idx) => idx !== index);
        setSavedProtocols(updated);
        const key = getStorageKey(effectiveClinicId, effectiveDoctorId);
        persistSnippetsCache(key, updated);

        toast.success(`Snippet "${snippet.name}" deleted`);

        try {
            if (snippet.id) {
                await supabase.from('handwritten_protocols').delete().eq('id', snippet.id);
            } else if (effectiveClinicId) {
                await supabase.from('handwritten_protocols').delete().eq('clinic_id', effectiveClinicId).eq('name', snippet.name);
            }
        } catch (err) {
            console.warn('Could not delete snippet from cloud:', err);
        }
    };

    const getSelectionBounds = () => {
        if (selectedPathIndices.length === 0) return null;
        let minX = 1, minY = 1, maxX = 0, maxY = 0;
        let hasPoints = false;
        selectedPathIndices.forEach(idx => {
            const path = pages[currentPageIndex]?.[idx];
            if (path) {
                path.points.forEach(p => {
                    const x = p.x;
                    const y = p.y;
                    if (!hasPoints) { minX = x; maxX = x; minY = y; hasPoints = true; }
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                });
            }
        });
        if (!hasPoints) return null;
        return { minX, minY, maxX, maxY };
    };

    const clearSelectedPaths = () => {
        if (selectedPathIndices.length === 0) return;
        const updatedPages = [...pages];
        const page = (updatedPages[currentPageIndex] || []).filter((_, idx) => !selectedPathIndices.includes(idx));
        updatedPages[currentPageIndex] = page;
        setPages(updatedPages);
        setSelectedPathIndices([]);
        setToolMode('pen');
        pushHistory(updatedPages);

        if (onPathsChange) onPathsChange(updatedPages);
        redrawStatic(page);
        isDirtyRef.current = true;
    };

    const duplicateSelection = () => {
        if (selectedPathIndices.length === 0) return;
        const selectedPaths = selectedPathIndices.map(idx => pages[currentPageIndex][idx]);
        const duplicatedPaths = selectedPaths.map(path => ({
            ...path,
            points: path.points.map(p => ({ x: p.x + 0.03, y: p.y + 0.03 }))
        }));
        const updatedPages = [...pages];
        const startIdx = (updatedPages[currentPageIndex] || []).length;
        updatedPages[currentPageIndex] = [...(updatedPages[currentPageIndex] || []), ...duplicatedPaths];
        setPages(updatedPages);
        
        const newSelected = duplicatedPaths.map((_, i) => startIdx + i);
        setSelectedPathIndices(newSelected);
        pushHistory(updatedPages);

        if (onPathsChange) onPathsChange(updatedPages);
        redrawStatic(updatedPages[currentPageIndex]);
        isDirtyRef.current = true;
    };

    const changeSelectionColor = (newColor: string) => {
        if (selectedPathIndices.length === 0) return;
        const updatedPages = [...pages];
        const page = [...updatedPages[currentPageIndex]];
        selectedPathIndices.forEach(idx => {
            if (page[idx]) {
                page[idx] = { ...page[idx], color: newColor };
            }
        });
        updatedPages[currentPageIndex] = page;
        setPages(updatedPages);
        pushHistory(updatedPages);

        if (onPathsChange) onPathsChange(updatedPages);
        redrawStatic(page);
        isDirtyRef.current = true;
    };

    const scaleSelection = (factor: number) => {
        if (selectedPathIndices.length === 0) return;
        
        let minX = 1, minY = 1, maxX = 0, maxY = 0;
        let hasPoints = false;
        selectedPathIndices.forEach(idx => {
           const path = pages[currentPageIndex][idx];
           if(path) {
               path.points.forEach(p => {
                   if(!hasPoints) { minX = p.x; maxX = p.x; minY = p.y; maxY = p.y; hasPoints = true; }
                   if(p.x < minX) minX = p.x;
                   if(p.x > maxX) maxX = p.x;
                   if(p.y < minY) minY = p.y;
                   if(p.y > maxY) maxY = p.y;
               });
           }
        });
        if (!hasPoints) return;
        const centerX = (minX + maxX) / 2;
        const centerY = (minY + maxY) / 2;
        
        const updatedPages = [...pages];
        const page = [...updatedPages[currentPageIndex]];
        selectedPathIndices.forEach(idx => {
            if (page[idx]) {
                page[idx] = {
                    ...page[idx],
                    points: page[idx].points.map(p => ({
                        ...p,
                        x: centerX + (p.x - centerX) * factor,
                        y: centerY + (p.y - centerY) * factor
                    }))
                };
            }
        });
        updatedPages[currentPageIndex] = page;
        setPages(updatedPages);
        pushHistory(updatedPages);

        if (onPathsChange) onPathsChange(updatedPages);
        redrawStatic(page);
        isDirtyRef.current = true;
    };

    const rotateSelection = (deg: number) => {
        if (selectedPathIndices.length === 0) return;
        const bounds = getSelectionBounds();
        if (!bounds) return;
        const cx = (bounds.minX + bounds.maxX) / 2;
        const cy = (bounds.minY + bounds.maxY) / 2;
        const rad = (deg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);

        const updatedPages = [...pages];
        const page = [...updatedPages[currentPageIndex]];
        selectedPathIndices.forEach((idx) => {
            if (page[idx]) {
                page[idx] = {
                    ...page[idx],
                    points: page[idx].points.map((p) => {
                        const dx = p.x - cx;
                        const dy = p.y - cy;
                        return {
                            ...p,
                            x: cx + dx * cos - dy * sin,
                            y: cy + dx * sin + dy * cos,
                        };
                    }),
                };
            }
        });
        updatedPages[currentPageIndex] = page;
        setPages(updatedPages);
        pushHistory(updatedPages);
        if (onPathsChange) onPathsChange(updatedPages);
        redrawStatic(page);
        isDirtyRef.current = true;
    };

    const pasteProtocol = (protocolPaths: any[] = []) => {
        if (!protocolPaths || protocolPaths.length === 0) return;

        // Deep clone to ensure immutability of the saved snippet
        const clonedPaths = protocolPaths.map((path: any) => ({
            ...path,
            points: path.points.map((p: any) => ({ ...p }))
        }));

        const updatedPages = [...pages];
        const startIdx = (updatedPages[currentPageIndex] || []).length;
        updatedPages[currentPageIndex] = [...(updatedPages[currentPageIndex] || []), ...clonedPaths];
        setPages(updatedPages);

        const newSelected = clonedPaths.map((_, i) => startIdx + i);
        setSelectedPathIndices(newSelected);
        setToolMode('select');
        pushHistory(updatedPages);

        redrawStatic(updatedPages[currentPageIndex]);
        isDirtyRef.current = true;

        if (onPathsChange) onPathsChange(updatedPages);
        toast.info('Snippet pasted. You can drag or scale it.');
    };
    
    const unselect = () => {
        setSelectedPathIndices([]);
        setToolMode('pen');
        isDirtyRef.current = true;
    };

    const onPointerUp = (e?: React.PointerEvent) => commitStroke(e);
    const onPointerCancel = (e: React.PointerEvent) => {
        if (e.pointerType === 'touch' && toolMode !== 'select') return;
        if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) return;
        // Immediately discard only if the active drawing pointer itself was canceled
        isDrawingRef.current = false;
        activePointerIdRef.current = null;
        if (toolbarRef.current) toolbarRef.current.style.opacity = '1';
        tempEraserTipRef.current = false;
        lastEraserPosRef.current = null;
        currentPathRef.current = [];
        lastTouchDistanceRef.current = null;
        isDirtyRef.current = true;
        if (eraserCursorRef.current) {
            eraserCursorRef.current.style.display = 'none';
        }
    };

    const handleUndo = () => {
        if (historyStepRef.current > 0) {
            const nextStep = historyStepRef.current - 1;
            const snapshot = historyRef.current[nextStep];
            historyStepRef.current = nextStep;
            setHistoryStep(nextStep);
            setPages(snapshot);
            redrawStatic(snapshot[currentPageIndex] || []);
            isDirtyRef.current = true;
            emitPathsChange(snapshot);
        }
    };

    const handleRedo = () => {
        if (historyStepRef.current < historyRef.current.length - 1) {
            const nextStep = historyStepRef.current + 1;
            const snapshot = historyRef.current[nextStep];
            historyStepRef.current = nextStep;
            setHistoryStep(nextStep);
            setPages(snapshot);
            redrawStatic(snapshot[currentPageIndex] || []);
            isDirtyRef.current = true;
            emitPathsChange(snapshot);
        }
    };

    const handleClear = () => {
        const updated = [...pages];
        updated[currentPageIndex] = [];
        setPages(updated);
        pushHistory(updated);
        emitPathsChange(updated);

        requestAnimationFrame(() => {
            redrawStatic([]);
            isDirtyRef.current = true;
        });
    };

    // ── PAGE MANAGEMENT
    const addPage = () => {
        setPages([...pages, []]);
        setCurrentPageIndex(pages.length);
    };

    const deleteCurrentPage = () => {
        if (pages.length <= 1) return;
        const newPages = pages.filter((_, i) => i !== currentPageIndex);
        setPages(newPages);
        setCurrentPageIndex(Math.max(0, currentPageIndex - 1));
        emitPathsChange(newPages);
    };

    // Keep orientation/resize listener synced to latest pages & canvas helpers (no stale closure wipe!)
    useEffect(() => {
        syncLayoutRefs.current = {
            fitCanvas,
            redrawStatic,
            redrawPage,
            pages,
            pageIndex: currentPageIndex,
        };
    }, [fitCanvas, redrawStatic, redrawPage, pages, currentPageIndex]);

    const handleSave = async () => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const activePages = Array.isArray(latestPagesRef.current) ? latestPagesRef.current : pages;

        try {
            if (canvas.width <= 0 || canvas.height <= 0) {
                fitCanvas();
            }
            // Render each page to image
            const images: string[] = [];
            for (let i = 0; i < activePages.length; i++) {
                redrawStatic(activePages[i] || []);
                redrawPage();
                images.push(canvas.toDataURL('image/png', 1.0));
            }

            // Return to current page state for UI
            redrawStatic(activePages[currentPageIndex] || []);
            redrawPage();
            hasPendingFlushRef.current = false;
            onSave(images.length > 1 ? images : images[0], activePages);
        } catch (err: any) {
            console.error('[DigitalPrescription] Save render error:', err);
            toast.error(`Could not export canvas image: ${err?.message || 'Export failed'}. Please keep this view open and try Save again.`);
        }
    };

    const handleWheel = (e: React.WheelEvent) => {
        if (e.ctrlKey) {
            e.preventDefault();
            const delta = e.deltaY > 0 ? 0.9 : 1.1;
            setScale(s => Math.min(Math.max(s * delta, 0.5), 4));
        }
    };

    if (!mounted || typeof document === 'undefined') return null;

    return createPortal(
        <div
            style={{
                position: 'fixed', inset: 0, zIndex: 1000, // Very high z-index to stay on top
                background: '#f1f5f9',
                display: 'flex', flexDirection: 'column',
                padding: 0,
            }}
            onWheel={handleWheel}
        >
            {/* ── Eraser Cursor Overlay */}
            <div 
                ref={eraserCursorRef}
                style={{
                    position: 'fixed',
                    left: 0,
                    top: 0,
                    width: 0,
                    height: 0,
                    border: '2px solid rgba(255, 255, 255, 0.75)',
                    borderRadius: '50%',
                    backgroundColor: 'rgba(59, 130, 246, 0.2)',
                    transform: 'translate3d(-50%, -50%, 0)',
                    pointerEvents: 'none',
                    zIndex: 200,
                    boxShadow: '0 0 10px rgba(0,0,0,0.2)',
                    display: 'none'
                }}
            />
            {/* ── Apple Pencil Hover / S-Pen Air View Preview */}
            <div
                ref={hoverCursorRef}
                style={{
                    position: 'fixed',
                    left: 0,
                    top: 0,
                    width: 0,
                    height: 0,
                    border: '1.5px solid #00009F',
                    borderRadius: '50%',
                    backgroundColor: 'rgba(255,255,255,0.2)',
                    transform: 'translate3d(-50%, -50%, 0)',
                    pointerEvents: 'none',
                    zIndex: 200,
                    display: 'none',
                }}
            />
            {/* ── Floating Draggable Canvas Toolbar (Ultra-Slim Single-Row Liquid Glass Capsule) ── */}
            <div 
                ref={toolbarRef}
                className="hidden md:flex fixed w-fit max-w-[calc(100vw-1rem)] flex-nowrap justify-start bg-white/90 dark:bg-slate-900/90 border border-white/80 dark:border-white/20 px-1.5 py-1 rounded-full items-center gap-1 shadow-[0_10px_28px_-8px_rgba(15,23,42,0.2),inset_0_1px_1px_rgba(255,255,255,0.9)] z-50 select-none touch-manipulation"
                style={{
                    transform: `translate3d(calc(-50% + ${toolbarPos.x}px), ${toolbarPos.y}px, 0) rotate(${toolbarTilt.toFixed(2)}deg)`,
                    transition: isDraggingToolbarRef.current ? 'none' : 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)',
                    willChange: 'transform',
                    isolation: 'isolate',
                    left: '50%',
                    top: '0px',
                }}
                onPointerDown={handleToolbarPointerDown}
                onPointerMove={handleToolbarPointerMove}
                onPointerUp={handleToolbarPointerUp}
                onPointerCancel={handleToolbarPointerUp}
            >
                {/* Drag Handle (touch-none isolated strictly to handle so buttons tap crisply with finger or pen) */}
                <div className="drag-handle touch-none cursor-grab active:cursor-grabbing text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 pl-0.5 pr-1 border-r border-border py-0.5 shrink-0">
                    <GripVertical className="w-3.5 h-3.5" />
                </div>

                <div className="flex items-center gap-1 flex-nowrap shrink-0">
                    <Button variant="ghost" size="icon" onClick={safeClose} className="shrink-0 h-7 w-7 text-foreground hover:bg-muted rounded-full" title="Close (draft auto-saved)"><X className="w-3.5 h-3.5" /></Button>

                    <div className="flex items-center gap-0.5 bg-muted/60 dark:bg-slate-800/60 p-0.5 rounded-full shrink-0">
                        <Button variant="ghost" size="sm" {...createToolbarTapProps('history-undo', handleUndo)} disabled={historyStep === 0} className="h-7 w-7 p-0 text-foreground disabled:opacity-30 rounded-full">
                            <Undo className="w-3.5 h-3.5" />
                        </Button>
                        <Button variant="ghost" size="sm" {...createToolbarTapProps('history-redo', handleRedo)} disabled={historyStep === history.length - 1} className="h-7 w-7 p-0 text-foreground disabled:opacity-30 rounded-full">
                            <Redo className="w-3.5 h-3.5" />
                        </Button>
                        <Button
                            variant="ghost"
                            size="sm"
                            disabled={pages[currentPageIndex]?.length === 0}
                            onClick={() => setClearConfirmOpen(true)}
                            onPointerUp={(e) => {
                                if (e.pointerType === 'pen' && (pages[currentPageIndex]?.length ?? 0) > 0) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setClearConfirmOpen(true);
                                }
                            }}
                            className="h-7 w-7 p-0 text-red-600 rounded-full"
                            title="Clear Page"
                        >
                            <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                    </div>

                    <div className="flex items-center gap-0.5 bg-muted/50 dark:bg-slate-800/50 p-0.5 rounded-full flex-nowrap shrink-0">
                        <div className="flex items-center gap-0.5">
                            <Button
                                variant={toolMode === 'eraser' ? "secondary" : "ghost"}
                                size="sm"
                                {...createToolbarTapProps('tool-eraser', () => {
                                    closeOtherMenus();
                                    setToolMode(toolMode === 'eraser' ? (activeBrush === 'marker' ? 'highlighter' : 'pen') : 'eraser');
                                    setSelectedPathIndices([]);
                                })}
                                className={`h-7 w-7 p-0 rounded-full ${toolMode==='eraser' ? 'bg-background shadow-sm ring-1 ring-border' : ''} text-foreground`}
                                title="Eraser (tap again to switch back to Pen)"
                            >
                                <Eraser className={`w-3.5 h-3.5 ${toolMode==='eraser' ? 'text-blue-600' : 'text-muted-foreground'}`} />
                            </Button>
                            <Button
                                variant={toolMode === 'lasso' ? "secondary" : "ghost"}
                                size="sm"
                                {...createToolbarTapProps('tool-lasso', () => {
                                    closeOtherMenus();
                                    setToolMode(toolMode === 'lasso' ? (activeBrush === 'marker' ? 'highlighter' : 'pen') : 'lasso');
                                    setSelectedPathIndices([]);
                                })}
                                className={`h-7 w-7 p-0 rounded-full ${toolMode==='lasso' ? 'bg-background shadow-sm ring-1 ring-border' : ''} text-foreground`}
                                title="Lasso Select (tap again to switch back to Pen)"
                            >
                                <Scissors className={`w-3.5 h-3.5 ${toolMode==='lasso' ? 'text-blue-600' : 'text-muted-foreground'}`} />
                            </Button>
                            <div className="relative" ref={brushPanelRef}>
                                <Button
                                    variant={(toolMode === 'pen' || toolMode === 'highlighter') ? "secondary" : "ghost"}
                                    size="sm"
                                    {...createToolbarTapProps('menu-brush', () => {
                                        closeOtherMenus('brush');
                                        if (toolMode !== 'pen' && toolMode !== 'highlighter') {
                                            setToolMode(activeBrush === 'marker' ? 'highlighter' : 'pen');
                                            setSelectedPathIndices([]);
                                            setIsBrushPanelOpen(false);
                                        } else {
                                            setIsBrushPanelOpen((v) => !v);
                                        }
                                    })}
                                    className={`h-7 px-2 gap-1 rounded-full text-[11px] font-bold text-foreground ${(toolMode === 'pen' || toolMode === 'highlighter') ? 'bg-background shadow-sm ring-1 ring-border' : ''}`}
                                    title="Brushes, Pressure Curve & Stabilisation"
                                >
                                    {renderBrushIcon(activeBrush, 'w-3.5 h-3.5')}
                                    <span className="hidden xl:inline">{BRUSH_SPECS[activeBrush].label}</span>
                                </Button>
                                {isBrushPanelOpen && (
                                    <div className="absolute top-full left-0 mt-2 w-64 rounded-2xl border border-white/80 dark:border-white/15 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl shadow-[0_20px_50px_-12px_rgba(15,23,42,0.25),inset_0_1.5px_1px_rgba(255,255,255,0.9)] p-3 z-[120] space-y-3 animate-in fade-in-0 slide-in-from-top-1 duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]">
                                        <div>
                                            <p className="text-[10px] font-black uppercase tracking-wider text-slate-400 mb-1.5">Brushes</p>
                                            <div className="grid grid-cols-3 gap-1">
                                                {(Object.keys(BRUSH_SPECS) as BrushId[]).map((bid) => (
                                                    <button
                                                        key={bid}
                                                        type="button"
                                                        {...createToolbarTapProps(`brush-${bid}`, () => {
                                                            setActiveBrush(bid);
                                                            setToolMode(bid === 'marker' ? 'highlighter' : 'pen');
                                                            setIsBrushPanelOpen(false);
                                                        })}
                                                        className={`px-2 py-1.5 rounded-xl text-[10px] font-bold border transition-all flex items-center justify-center gap-1 ${activeBrush === bid ? 'bg-primary text-white border-primary shadow-xs [&>svg]:!text-white' : 'bg-slate-100/70 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 border-transparent hover:border-slate-300'}`}
                                                    >
                                                        {renderBrushIcon(bid, 'w-3 h-3')}
                                                        <span>{BRUSH_SPECS[bid].label}</span>
                                                    </button>
                                                ))}
                                            </div>
                                        </div>

                                        <div>
                                            <p className="text-[10px] font-black uppercase tracking-wider text-slate-400 mb-1.5">Pressure Curve</p>
                                            <div className="grid grid-cols-3 gap-1">
                                                {(['soft', 'linear', 'firm'] as PressureCurveMode[]).map((mode) => (
                                                    <button
                                                        key={mode}
                                                        type="button"
                                                        {...createToolbarTapProps(`pressure-${mode}`, () => setPressureCurve(mode))}
                                                        className={`py-1 rounded-lg text-[10px] font-bold capitalize border ${pressureCurve === mode ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-transparent' : 'bg-slate-100/60 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 border-transparent'}`}
                                                    >
                                                        {mode}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>

                                        <div className="space-y-1">
                                            <div className="flex justify-between text-[10px] font-bold text-slate-500">
                                                <span>Stabilisation</span>
                                                <span>{stabilisation}%</span>
                                            </div>
                                            <input
                                                type="range"
                                                min="0"
                                                max="90"
                                                value={stabilisation}
                                                onChange={(e) => setStabilisation(parseInt(e.target.value))}
                                                className="w-full h-1.5 rounded-full accent-primary cursor-pointer"
                                            />
                                        </div>

                                        <div className="space-y-1">
                                            <div className="flex justify-between text-[10px] font-bold text-slate-500">
                                                <span>Opacity</span>
                                                <span>{Math.round(penOpacity * 100)}%</span>
                                            </div>
                                            <input
                                                type="range"
                                                min="15"
                                                max="100"
                                                value={Math.round(penOpacity * 100)}
                                                onChange={(e) => setPenOpacity(parseInt(e.target.value) / 100)}
                                                className="w-full h-1.5 rounded-full accent-primary cursor-pointer"
                                            />
                                        </div>

                                        <div>
                                            <p className="text-[10px] font-black uppercase tracking-wider text-slate-400 mb-1.5">Recent Colors</p>
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                {recentColors.map((rc) => (
                                                    <button
                                                        key={rc}
                                                        type="button"
                                                        {...createToolbarTapProps(`recent-${rc}`, () => {
                                                            setPenColor(rc);
                                                            setIsBrushPanelOpen(false);
                                                        })}
                                                        className={`w-6 h-6 rounded-full border ${penColor === rc ? 'ring-2 ring-primary border-white scale-110' : 'border-black/15'}`}
                                                        style={{ backgroundColor: rc }}
                                                    />
                                                ))}
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>
                            
                            {toolMode === 'select' && selectedPathIndices.length > 0 && (
                                <>
                                  <div className="w-[1px] h-4 bg-border mx-1" />
                                  
                                  {/* Save Snippet */}
                                  <Button 
                                      variant="ghost" 
                                      size="sm" 
                                      {...createToolbarTapProps('selection-save-snippet', () => triggerSaveSnippetModal('selection'))}
                                      className="h-8 text-pink-600 font-bold bg-pink-50 hover:bg-pink-100 rounded-md" 
                                      title="Save selection as snippet"
                                  >
                                      <Copy className="w-4 h-4 mr-1" /> Save
                                  </Button>

                                  {/* Three Dots More Actions Menu */}
                                  <div className="relative font-bold text-sm text-foreground" ref={actionsMenuRef}>
                                      <Button 
                                          variant="ghost" 
                                          size="sm" 
                                          {...createToolbarTapProps('menu-actions', () => {
                                              closeOtherMenus('actions');
                                              setIsActionsMenuOpen((v) => !v);
                                          })}
                                          className="h-8 w-8 p-0 text-slate-600 bg-slate-50 hover:bg-slate-100 rounded-md"
                                          title="More actions"
                                      >
                                          <Settings2 className="w-4 h-4" />
                                      </Button>
                                      {isActionsMenuOpen && (
                                          <div className="absolute top-full left-0 mt-1.5 w-44 bg-white/90 dark:bg-slate-900/90 border border-white/80 dark:border-white/15 rounded-2xl shadow-[0_16px_40px_-10px_rgba(15,23,42,0.24),inset_0_1px_1px_rgba(255,255,255,0.9)] p-2 z-[101] animate-in fade-in-0 slide-in-from-top-1 duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]">
                                              <button 
                                                  onClick={() => { duplicateSelection(); setIsActionsMenuOpen(false); }} 
                                                  className="w-full text-left px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg flex items-center gap-2"
                                              >
                                                  <Copy className="w-3.5 h-3.5" /> Duplicate
                                              </button>
                                              
                                              <div className="h-[1px] bg-border my-1" />
                                              
                                              <div className="px-3 py-1 text-[9px] font-bold text-slate-400 uppercase">Scale</div>
                                              <div className="flex gap-1 px-2 pb-1">
                                                  <button 
                                                      onClick={() => { scaleSelection(1.1); }} 
                                                      className="flex-1 text-center py-1 text-[10px] font-black bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 rounded border border-border"
                                                  >
                                                      +10%
                                                  </button>
                                                  <button 
                                                      onClick={() => { scaleSelection(0.9); }} 
                                                      className="flex-1 text-center py-1 text-[10px] font-black bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 rounded border border-border"
                                                  >
                                                      -10%
                                                  </button>
                                              </div>

                                              <div className="h-[1px] bg-border my-1" />
                                              
                                              <div className="px-3 py-1 text-[9px] font-bold text-slate-400 uppercase">Rotate</div>
                                              <div className="flex gap-1 px-2 pb-1">
                                                  <button 
                                                      onClick={() => rotateSelection(-15)} 
                                                      className="flex-1 text-center py-1 text-[10px] font-black bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 rounded border border-border flex items-center justify-center gap-1"
                                                  >
                                                      <RotateCw className="w-3 h-3 -scale-x-100" /> -15°
                                                  </button>
                                                  <button 
                                                      onClick={() => rotateSelection(15)} 
                                                      className="flex-1 text-center py-1 text-[10px] font-black bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 rounded border border-border flex items-center justify-center gap-1"
                                                  >
                                                      <RotateCw className="w-3 h-3" /> +15°
                                                  </button>
                                              </div>

                                              <div className="h-[1px] bg-border my-1" />

                                              <div className="px-3 py-1 text-[9px] font-bold text-slate-400 uppercase">Color</div>
                                              <div className="flex gap-1.5 px-3 py-1 justify-center">
                                                  {['#00009F', '#dc2626', '#16a34a', '#000000'].map((color) => (
                                                      <button
                                                          key={color}
                                                          onClick={() => { changeSelectionColor(color); setIsActionsMenuOpen(false); }}
                                                          className="w-4 h-4 rounded-full border border-black/10 shadow-sm shrink-0"
                                                          style={{ backgroundColor: color }}
                                                      />
                                                  ))}
                                              </div>
                                          </div>
                                      )}
                                  </div>

                                  <Button variant="ghost" size="sm" onClick={unselect} className="h-8 text-slate-500 hover:bg-slate-100 rounded-md">
                                      Done
                                  </Button>
                                </>
                            )}

                            {(toolMode === 'pen' || toolMode === 'highlighter' || toolMode === 'line' || toolMode === 'circle' || toolMode === 'rect') && (
                                <div className="flex items-center gap-1 ml-1">
                                    {['#0f172a', '#00009F', '#dc2626'].map((swatch) => (
                                        <button
                                            key={swatch}
                                            type="button"
                                            {...createToolbarTapProps(`swatch-${swatch}`, () => {
                                                closeOtherMenus();
                                                setPenColor(swatch);
                                            })}
                                            className={`w-5 h-5 rounded-full border transition-transform ${penColor === swatch ? 'scale-115 ring-2 ring-primary/50 border-white' : 'border-black/15 hover:scale-110'}`}
                                            style={{ backgroundColor: swatch }}
                                            title={`Ink ${swatch}`}
                                        />
                                    ))}
                                    <div className="relative flex items-center" ref={colorPanelRef}>
                                        <button
                                            type="button"
                                            {...createToolbarTapProps('menu-color', () => {
                                                closeOtherMenus('color');
                                                setIsColorPanelOpen((v) => !v);
                                            })}
                                            className={`relative w-6 h-6 ml-0.5 rounded-full cursor-pointer shrink-0 p-[4px] shadow-sm transition-transform hover:scale-110 active:scale-95 ${isColorPanelOpen ? 'ring-2 ring-primary' : ''}`}
                                            style={{
                                                background: 'conic-gradient(from 0deg, #ef4444, #f97316, #eab308, #22c55e, #06b6d4, #3b82f6, #8b5cf6, #ec4899, #ef4444)',
                                            }}
                                            title="More Ink Colors"
                                            aria-label="Choose ink color"
                                        >
                                            <span
                                                className="block w-full h-full rounded-full ring-1 ring-black/15"
                                                style={{ backgroundColor: penColor }}
                                            />
                                        </button>
                                        <input
                                            ref={customColorInputRef}
                                            type="color"
                                            value={penColor}
                                            onChange={(e) => {
                                                setPenColor(e.target.value);
                                                setIsColorPanelOpen(false);
                                            }}
                                            className="sr-only"
                                            tabIndex={-1}
                                            aria-hidden="true"
                                        />
                                        {isColorPanelOpen && (
                                            <div className="absolute top-full left-1/2 -translate-x-1/2 mt-2 w-56 rounded-2xl border border-white/80 dark:border-white/15 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl shadow-[0_20px_50px_-12px_rgba(15,23,42,0.28),inset_0_1.5px_1px_rgba(255,255,255,0.9)] p-3 z-[120] space-y-2.5 animate-in fade-in-0 slide-in-from-top-1 duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]">
                                                <div className="flex items-center justify-between">
                                                    <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">Ink Colors</p>
                                                    <button
                                                        type="button"
                                                        onClick={() => customColorInputRef.current?.click()}
                                                        className="text-[10px] font-bold text-primary hover:underline px-1.5 py-0.5 rounded-md"
                                                    >
                                                        Custom Wheel
                                                    </button>
                                                </div>
                                                <div className="grid grid-cols-6 gap-2">
                                                    {[
                                                        '#0f172a', '#00009F', '#2563eb', '#0284c7', '#0d9488', '#16a34a',
                                                        '#ca8a04', '#ea580c', '#dc2626', '#db2777', '#7c3aed', '#64748b',
                                                    ].map((c) => (
                                                        <button
                                                            key={c}
                                                            type="button"
                                                            {...createToolbarTapProps(`palette-${c}`, () => {
                                                                setPenColor(c);
                                                                setIsColorPanelOpen(false);
                                                            })}
                                                            className={`w-6 h-6 rounded-full border transition-transform ${penColor.toLowerCase() === c.toLowerCase() ? 'ring-2 ring-primary border-white scale-115 shadow-sm' : 'border-black/15 hover:scale-110'}`}
                                                            style={{ backgroundColor: c }}
                                                            aria-label={`Select color ${c}`}
                                                        />
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>

                        {(toolMode === 'pen' || toolMode === 'highlighter' || toolMode === 'line' || toolMode === 'circle' || toolMode === 'rect' || toolMode === 'eraser') && (() => {
                            const activeSize = toolMode === 'eraser' ? eraserSize : penSize;
                            const pct = ((activeSize - 1) / 19) * 100;
                            const activeTint = toolMode === 'eraser' ? '#64748b' : penColor;
                            return (
                            <div className="flex items-center gap-1.5 px-1.5 border-l border-border/70 h-6 shrink-0">
                                <span
                                    className="rounded-full shrink-0 transition-all duration-200 ease-out shadow-xs ring-1 ring-black/10"
                                    style={{
                                        width: `${Math.max(6, Math.min(18, activeSize + 4))}px`,
                                        height: `${Math.max(6, Math.min(18, activeSize + 4))}px`,
                                        backgroundColor: activeTint,
                                        opacity: toolMode === 'highlighter' ? 0.45 : 1,
                                    }}
                                />
                                <div className="relative flex items-center w-16 lg:w-24 xl:w-32 h-5">
                                    {/* Thin 2px base line */}
                                    <div
                                        aria-hidden="true"
                                        className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 h-[2px] rounded-full"
                                        style={{
                                            background: `linear-gradient(to right, ${activeTint} 0%, ${activeTint} ${pct}%, rgba(148,163,184,0.3) ${pct}%, rgba(148,163,184,0.3) 100%)`,
                                        }}
                                    />
                                    {/* Local swell highlight right where the user is swiping */}
                                    <div
                                        aria-hidden="true"
                                        className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-7 h-[6px] rounded-full transition-all duration-200 ease-out"
                                        style={{
                                            left: `calc(${pct}% + ${(8 - (pct / 100) * 16).toFixed(1)}px)`,
                                            backgroundColor: activeTint,
                                            opacity: isSlidingSize ? 0.55 : 0,
                                            transform: `translate(-50%, -50%) scaleX(${isSlidingSize ? 1.15 : 0.6}) scaleY(${isSlidingSize ? 1 : 0.3})`,
                                        }}
                                    />
                                    {/* Floating Head Number Badge tracking the thumb (works on slow & fast drags) */}
                                    <div
                                        aria-hidden="true"
                                        className="pointer-events-none absolute -top-7 z-20 px-2 py-0.5 rounded-full text-[11px] font-black tabular-nums text-white shadow-lg"
                                        style={{
                                            left: `calc(${pct}% + ${(8 - (pct / 100) * 16).toFixed(1)}px)`,
                                            backgroundColor: activeTint,
                                            opacity: isSlidingSize ? 1 : 0,
                                            transform: `translate(-50%, ${isSlidingSize ? '0px' : '6px'}) scale(${isSlidingSize ? 1.05 : 0.75}) rotate(${sliderTilt.toFixed(1)}deg)`,
                                            transition: isSlidingSize
                                                ? 'transform 140ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms ease'
                                                : 'transform 340ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease',
                                        }}
                                    >
                                        {activeSize}
                                    </div>
                                    <input
                                        type="range"
                                        min="1"
                                        max="20"
                                        value={activeSize}
                                        onPointerDown={() => setIsSlidingSize(true)}
                                        onPointerUp={() => {
                                            setIsSlidingSize(false);
                                            setSliderTilt(0);
                                        }}
                                        onPointerCancel={() => {
                                            setIsSlidingSize(false);
                                            setSliderTilt(0);
                                        }}
                                        onChange={(e) => {
                                            const val = parseInt(e.target.value);
                                            const now = performance.now();
                                            const dt = Math.max(12, now - lastSizeValRef.current.ts);
                                            const dv = val - lastSizeValRef.current.val;
                                            lastSizeValRef.current = { val, ts: now };
                                            const dirBias = dv === 0 ? 0 : dv > 0 ? 5 : -5;
                                            const velTilt = (dv / dt) * 420;
                                            setSliderTilt(Math.max(-16, Math.min(16, dirBias + velTilt)));
                                            if (sliderTiltTimerRef.current) window.clearTimeout(sliderTiltTimerRef.current);
                                            sliderTiltTimerRef.current = window.setTimeout(() => setSliderTilt(0), 180);
                                            if (toolMode === 'eraser') setEraserSize(val);
                                            else setPenSize(val);
                                        }}
                                        className="relative z-10 w-full h-6 bg-transparent appearance-none cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-primary [&::-webkit-slider-thumb]:shadow-md [&::-webkit-slider-thumb]:transition-transform [&::-webkit-slider-thumb]:duration-150 hover:[&::-webkit-slider-thumb]:scale-115 active:[&::-webkit-slider-thumb]:scale-125"
                                    />
                                </div>
                                {toolMode === 'eraser' && (
                                    <button
                                        type="button"
                                        {...createToolbarTapProps('eraser-mode', () => setEraserMode(prev => prev === 'precision' ? 'stroke' : 'precision'))}
                                        className="text-[10px] font-bold px-2 py-0.5 rounded-full border border-border bg-background hover:bg-muted text-foreground transition-all shadow-xs"
                                        title={eraserMode === 'precision' ? "Pixel Eraser (erases touched area)" : "Object Eraser (erases entire stroke)"}
                                    >
                                        {eraserMode === 'precision' ? 'Pixel Eraser' : 'Object Eraser'}
                                    </button>
                                )}
                            </div>
                            );
                        })()}
                        
                        {/* Saved Protocols Dropdown */}
                        <div className="border-l border-border pl-1.5 flex items-center shrink-0">
                           <div className="relative" ref={dropdownRef}>
                               <Button 
                                   variant="ghost" 
                                   size="sm" 
                                   {...createToolbarTapProps('menu-snippets', () => {
                                       closeOtherMenus('snippets');
                                       setIsDropdownOpen((v) => !v);
                                   })}
                                   className="h-7 px-2 text-[11px] text-blue-600 bg-blue-50/80 hover:bg-blue-100 font-bold rounded-full flex items-center gap-1"
                               >
                                  <BookOpen className="w-3.5 h-3.5" /> Snippets
                                  {savedProtocols.length > 0 && (
                                      <span className="text-[9px] bg-blue-600 text-white rounded-full px-1.5 py-0 leading-tight">
                                          {savedProtocols.length}
                                      </span>
                                  )}
                                </Button>
                                {isDropdownOpen && (
                                    <div className="absolute top-full right-0 sm:left-0 sm:right-auto mt-1.5 w-64 max-w-[calc(100vw-2rem)] bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border border-slate-200/90 dark:border-white/15 rounded-2xl shadow-[0_20px_50px_-12px_rgba(15,23,42,0.32),inset_0_1.5px_1px_rgba(255,255,255,0.9)] p-2 z-[100] max-h-80 overflow-y-auto animate-in fade-in-0 slide-in-from-top-1 duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]">
                                        {/* Action to save current page or selection */}
                                        <div className="pb-2 border-b border-border space-y-1">
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                className="w-full text-xs font-bold text-blue-600 dark:text-blue-400 justify-start hover:bg-blue-50 dark:hover:bg-blue-950/40 h-8 gap-1.5"
                                                {...createToolbarTapProps('snippet-save-new', () => {
                                                    setIsDropdownOpen(false);
                                                    triggerSaveSnippetModal(
                                                        toolMode === 'select' && selectedPathIndices.length > 0 ? 'selection' : 'current_page'
                                                    );
                                                })}
                                            >
                                                <Plus className="w-3.5 h-3.5" />
                                                {toolMode === 'select' && selectedPathIndices.length > 0 
                                                    ? 'Save Selected as Snippet' 
                                                    : 'Save Current Writing as Snippet'}
                                            </Button>
                                        </div>

                                        <div className="pt-1.5 space-y-1">
                                            <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground px-2 py-0.5">
                                                Snippet Library ({savedProtocols.length})
                                            </p>
                                            {savedProtocols.length === 0 ? (
                                                <p className="text-xs text-muted-foreground p-3 text-center">
                                                    No snippets saved yet.<br />
                                                    Click <strong className="text-blue-600">Save Current Writing</strong> above or use Lasso to create one.
                                                </p>
                                            ) : (
                                                savedProtocols.map((p, i) => (
                                                    <div key={p.id || i} className="flex items-center justify-between gap-1 hover:bg-slate-100/80 dark:hover:bg-slate-800/80 rounded-lg pr-1 group">
                                                        <button 
                                                            type="button"
                                                            {...createToolbarTapProps(`snippet-paste-${p.id || i}`, () => { pasteProtocol(p.paths); setIsDropdownOpen(false); })}
                                                            className="flex-1 min-w-0 text-left px-2.5 py-2 text-xs font-bold text-foreground truncate"
                                                            title={`Insert "${p.name}" (${p.paths?.length || 0} strokes)`}
                                                        >
                                                            <span className="block truncate">{p.name}</span>
                                                            <span className="text-[9px] font-normal text-muted-foreground">
                                                                {p.paths?.length || 0} stroke(s)
                                                            </span>
                                                        </button>
                                                        <Button 
                                                            variant="ghost" 
                                                            size="icon" 
                                                            className="h-7 w-7 shrink-0 text-red-500/80 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                                                            title="Delete snippet"
                                                            {...createToolbarTapProps(`snippet-del-${p.id || i}`, () => {
                                                                setIsDropdownOpen(false);
                                                                setDeleteSnippetTarget({ index: i, item: p });
                                                            })}
                                                        >
                                                            <Trash2 className="w-3.5 h-3.5" />
                                                        </Button>
                                                    </div>
                                                ))
                                            )}
                                        </div>
                                    </div>
                                )}
                           </div>
                        </div>
                    </div>


                </div>

                <div className="flex items-center gap-1 shrink-0 pl-1 border-l border-border/60">
                    {draftSavedTick > 0 && (
                        <span
                            className="hidden xl:inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-500/15 border border-emerald-500/25 px-2 py-0.5 rounded-full shrink-0"
                            title="All strokes auto-saved safely on this device"
                        >
                            <Check className="w-2.5 h-2.5" /> Saved
                        </span>
                    )}
                    <div className="hidden lg:flex items-center gap-0.5 bg-muted/70 px-1.5 py-0.5 rounded-full">
                        <span className="text-[10px] font-bold text-muted-foreground">{Math.round(canvasTransform.scale * 100)}%</span>
                        <Button variant="ghost" size="icon" className="h-5 w-5 text-muted-foreground rounded-full" onClick={() => {
                            const reset = { x: 0, y: 0, scale: 1 };
                            applyGpuTransform(reset, true);
                            setCanvasTransform(reset);
                        }}>
                            <Settings2 className="w-2.5 h-2.5" />
                        </Button>
                    </div>
                    <Button size="sm" onClick={handleSave} className="h-7 px-2.5 bg-blue-600 hover:bg-blue-700 text-white shadow-sm rounded-full shrink-0 font-bold">
                        <Save className="w-3.5 h-3.5 mr-1" /> <span className="text-[11px]">Save</span>
                    </Button>
                </div>
            </div>

            {/* ── Main Canvas Area */}
            <div
                ref={scrollContainerRef}
                style={{
                    flex: 1,
                    overflowY: 'auto',
                    overflowX: 'hidden',
                    background: '#f1f5f9',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    padding: '0', 
                    touchAction: 'pan-y pinch-zoom', // Allow native-like scroll and zoom
                    WebkitUserSelect: 'none',
                    userSelect: 'none',
                    WebkitTouchCallout: 'none',
                }}
            >
                <div
                    ref={containerRef}
                    style={{
                        width: '100vw',
                        minHeight: '1130px', // Exact A4 height alignment with PrescriptionTemplate
                        aspectRatio: '1 / 1.414',
                        position: 'relative',
                        flexShrink: 0,
                        boxShadow: '0 10px 32px rgba(15, 23, 42, 0.12)',
                        transform: `translate3d(${transformRef.current.x}px, ${transformRef.current.y}px, 0) scale(${transformRef.current.scale})`,
                        transformOrigin: 'top center',
                        willChange: 'transform',
                        touchAction: 'none', // Drawing area still needs touchAction: none
                        WebkitUserSelect: 'none',
                        userSelect: 'none',
                        WebkitTouchCallout: 'none',
                        overscrollBehavior: 'none',
                    }}
                >
                    <div style={{
                        position: 'absolute', inset: 0,
                        WebkitUserSelect: 'none',
                        userSelect: 'none',
                        WebkitTouchCallout: 'none',
                    }}>
                        <PrescriptionTemplate
                            patient={patient}
                            visit={visit}
                            prescriptionCreatedAt={visit?.created_at}
                            handwrittenImage={null}
                            doctorId={doctorId}
                            doctorName={doctorName}
                            doctorQualifications={doctorQualifications}
                            doctorRegId={doctorRegId}
                            clinicName={clinicName}
                            clinicAddress={clinicAddress}
                            clinicPhone={clinicPhone}
                            clinicLogo={clinicLogo}
                            clinicWatermark={clinicWatermark}
                            clinicCaption={clinicCaption}
                            headerMode={headerMode}
                        // Only show template on first page
                        />
                        {/* Background for continuation pages */}
                        {currentPageIndex > 0 && (
                            <div style={{ position: 'absolute', inset: 0, background: '#fff' }} />
                        )}
                        {/* Branding for continuation pages */}
                        {currentPageIndex > 0 && (
                            <div style={{
                                position: 'absolute', top: '2em', right: '3em',
                                color: '#cbd5e1', fontSize: '1.5cqw', fontWeight: 800,
                                zIndex: 5
                            }}>
                                {(clinicName || 'CLINIC').toUpperCase()} — PAGE {currentPageIndex + 1}
                            </div>
                        )}
                    </div>

                    <canvas
                        ref={canvasRef}
                        tabIndex={-1}
                        style={{
                            position: 'absolute', inset: 0,
                            width: '100%', height: '100%',
                            zIndex: 20, cursor: 'crosshair', touchAction: 'none',
                            WebkitUserSelect: 'none',
                            userSelect: 'none',
                            WebkitTouchCallout: 'none',
                        }}
                        onPointerDown={onPointerDown}
                        onPointerMove={onPointerMove}
                        onPointerUp={onPointerUp}
                        onPointerLeave={(e) => {
                            onPointerUp(e);
                            if (eraserCursorRef.current) {
                                eraserCursorRef.current.style.display = 'none';
                            }
                        }}
                        onPointerEnter={(e) => {
                            if (toolMode === 'eraser' && eraserCursorRef.current) {
                                eraserCursorRef.current.style.display = 'block';
                            }
                        }}
                        onPointerCancel={onPointerCancel}
                    />
                    {(() => {
                        const bounds = getSelectionBounds();
                        if (!bounds || isDraggingSelection || isResizingSelection) return null;
                        
                        const topPercent = bounds.minY * 100;
                        const leftPercent = bounds.maxX * 100;

                        return (
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    clearSelectedPaths();
                                }}
                                style={{
                                    position: 'absolute',
                                    top: `calc(${topPercent}% - 42px)`,
                                    left: `calc(${leftPercent}%)`,
                                    transform: 'translateX(-100%)',
                                    zIndex: 100,
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    backgroundColor: '#ef4444',
                                    color: '#ffffff',
                                    border: 'none',
                                    borderRadius: '8px',
                                    padding: '6px 12px',
                                    fontSize: '11px',
                                    fontWeight: 800,
                                    cursor: 'pointer',
                                    boxShadow: '0 10px 15px -3px rgba(239, 68, 68, 0.3), 0 4px 6px -4px rgba(239, 68, 68, 0.3)',
                                    transition: 'all 0.2s',
                                    fontFamily: 'sans-serif'
                                }}
                                onMouseOver={(e) => (e.currentTarget.style.backgroundColor = '#dc2626')}
                                onMouseOut={(e) => (e.currentTarget.style.backgroundColor = '#ef4444')}
                            >
                                <Trash2 className="w-3.5 h-3.5" /> Clear
                            </button>
                        );
                    })()}
                </div>
            </div>

            {/* ── Floating Mobile Controls (Show only on Mobile) */}
            <div className="md:hidden fixed top-6 right-6 flex flex-col gap-4 z-[70]">
                <Button 
                    variant="secondary" 
                    size="icon" 
                    onClick={safeClose} 
                    className="h-12 w-12 rounded-full shadow-2xl bg-background/90 border border-border"
                >
                    <X className="w-6 h-6 text-foreground" />
                </Button>
                <Button 
                    variant="default" 
                    size="icon" 
                    onClick={handleSave} 
                    className="h-12 w-12 rounded-full shadow-2xl bg-blue-600 hover:bg-blue-700"
                >
                    <Save className="w-6 h-6 text-white" />
                </Button>
                {pages.length > 1 && (
                    <div className="h-12 w-12 rounded-full bg-background/90 border border-border flex items-center justify-center text-xs font-black shadow-lg">
                        {currentPageIndex + 1}/{pages.length}
                    </div>
                )}
            </div>

            {/* ── Pagination Bottom Bar (Hidden on Mobile) */}
            <div
                className="hidden md:flex bg-background/90 dark:bg-slate-900/95 border-t border-border px-6 py-4 items-center justify-between shrink-0 rounded-b-xl shadow-2xl"
                style={{
                    WebkitUserSelect: 'none',
                    userSelect: 'none',
                    WebkitTouchCallout: 'none',
                }}
            >
                <div className="flex items-center gap-3">
                    <div className="flex items-center gap-1 bg-muted rounded-lg p-1">
                        <Button
                            variant="ghost" size="sm"
                            disabled={currentPageIndex === 0}
                            onClick={() => setCurrentPageIndex(p => p - 1)}
                            className="h-8 w-8 p-0 text-foreground"
                        >
                            <ChevronLeft className="w-4 h-4" />
                        </Button>
                        <span className="px-3 text-sm font-bold text-foreground">
                            Page {currentPageIndex + 1} of {pages.length}
                        </span>
                        <Button
                            variant="ghost" size="sm"
                            disabled={currentPageIndex === pages.length - 1}
                            onClick={() => setCurrentPageIndex(p => p + 1)}
                            className="h-8 w-8 p-0 text-foreground"
                        >
                            <ChevronRight className="w-4 h-4" />
                        </Button>
                    </div>
                    {pages.length > 1 && (
                        <Button variant="ghost" size="sm" onClick={deleteCurrentPage} className="text-red-500 hover:text-red-600 h-8 font-bold">
                            Delete Page
                        </Button>
                    )}
                </div>

                <Button onClick={addPage} className="bg-primary text-white h-9 px-5 gap-2 rounded-full shadow-lg">
                    <Plus className="w-4 h-4" /> Add Page
                </Button>
            </div>
            {/* Save Snippet Dialog */}
            <Dialog open={isSaveSnippetModalOpen} onOpenChange={setIsSaveSnippetModalOpen}>
                <DialogContent className="max-w-md bg-background border border-border shadow-2xl rounded-2xl z-[1001]">
                    <DialogHeader>
                        <DialogTitle className="text-lg font-black flex items-center gap-2 text-foreground">
                            <BookOpen className="w-5 h-5 text-blue-600" />
                            Save Handwritten Snippet
                        </DialogTitle>
                        <DialogDescription className="text-xs text-muted-foreground">
                            Save clinical notes or prescription handwriting as a reusable snippet template.
                        </DialogDescription>
                    </DialogHeader>

                    <div className="space-y-4 py-2">
                        <div className="space-y-1.5">
                            <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                                Snippet Name
                            </Label>
                            <Input 
                                autoFocus
                                placeholder="e.g., Paracetamol Protocol, Fever Advice, Post-Op Care"
                                value={snippetNameInput}
                                onChange={(e) => setSnippetNameInput(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        e.preventDefault();
                                        confirmSaveSnippet();
                                    }
                                }}
                                className="font-bold text-sm h-11 rounded-xl"
                            />
                        </div>

                        <div className="p-3 bg-muted/50 rounded-xl border border-border flex items-center justify-between text-xs font-bold text-muted-foreground">
                            <span>Handwriting Source:</span>
                            <span className="text-blue-600 dark:text-blue-400 font-extrabold">
                                {snippetSaveTarget === 'selection' 
                                    ? `${selectedPathIndices.length} stroke(s) selected` 
                                    : `${pages[currentPageIndex]?.length || 0} stroke(s) on current page`}
                            </span>
                        </div>
                    </div>

                    <DialogFooter className="gap-2 sm:gap-0">
                        <Button 
                            variant="ghost" 
                            onClick={() => setIsSaveSnippetModalOpen(false)}
                            className="rounded-xl font-bold"
                        >
                            Cancel
                        </Button>
                        <Button 
                            onClick={confirmSaveSnippet}
                            disabled={isSavingSnippet || !snippetNameInput.trim()}
                            className="bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold gap-2 px-5"
                        >
                            {isSavingSnippet ? 'Saving...' : 'Save Snippet'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Clear Page Confirmation Dialog (Top-level Portal with z-[10000]) */}
            <AlertDialog open={clearConfirmOpen} onOpenChange={setClearConfirmOpen}>
                <AlertDialogContent className="rounded-[2rem] border-none shadow-2xl z-[10000]">
                    <AlertDialogHeader>
                        <div className="flex items-center gap-3 text-red-600 mb-2">
                            <AlertTriangle className="w-6 h-6" />
                            <AlertDialogTitle className="text-xl font-black">Clear Prescription?</AlertDialogTitle>
                        </div>
                        <AlertDialogDescription className="text-slate-500 font-bold">
                            This will permanently delete all your drawings on this page. This action cannot be undone.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter className="gap-2 sm:gap-0">
                        <AlertDialogCancel
                            onPointerUp={(e) => {
                                if (e.pointerType === 'pen') {
                                    e.preventDefault();
                                    setClearConfirmOpen(false);
                                }
                            }}
                            className="rounded-full font-bold border-slate-200"
                        >
                            Cancel
                        </AlertDialogCancel>
                        <AlertDialogAction
                            onClick={() => {
                                handleClear();
                                setClearConfirmOpen(false);
                            }}
                            onPointerUp={(e) => {
                                if (e.pointerType === 'pen') {
                                    e.preventDefault();
                                    handleClear();
                                    setClearConfirmOpen(false);
                                }
                            }}
                            className="rounded-full font-black uppercase tracking-widest text-[10px] bg-red-600 hover:bg-red-700 text-white px-6"
                        >
                            Yes, Clear Page
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            {/* Delete Snippet Confirmation Dialog */}
            <AlertDialog open={Boolean(deleteSnippetTarget)} onOpenChange={(o) => !o && setDeleteSnippetTarget(null)}>
                <AlertDialogContent className="rounded-[2rem] border-none shadow-2xl z-[10000]">
                    <AlertDialogHeader>
                        <div className="flex items-center gap-3 text-red-600 mb-2">
                            <Trash2 className="w-5 h-5" />
                            <AlertDialogTitle className="text-lg font-black">Delete Snippet?</AlertDialogTitle>
                        </div>
                        <AlertDialogDescription className="text-slate-500 font-semibold text-xs sm:text-sm">
                            Are you sure you want to delete &quot;{deleteSnippetTarget?.item?.name}&quot;? This cannot be undone.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter className="gap-2 sm:gap-0">
                        <AlertDialogCancel className="rounded-full font-bold border-slate-200">
                            Cancel
                        </AlertDialogCancel>
                        <AlertDialogAction
                            onClick={() => {
                                if (deleteSnippetTarget) {
                                    handleDeleteSnippet(deleteSnippetTarget.index, deleteSnippetTarget.item);
                                }
                                setDeleteSnippetTarget(null);
                            }}
                            className="rounded-full font-black uppercase tracking-widest text-[10px] bg-red-600 hover:bg-red-700 text-white px-6"
                        >
                            Delete Snippet
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>,
        document.body
    );
}

// Helper for conditional classes if not already imported
function cn(...classes: any[]) {
    return classes.filter(Boolean).join(' ');
}
