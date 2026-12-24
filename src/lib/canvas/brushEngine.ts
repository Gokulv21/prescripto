import { getStroke } from 'perfect-freehand';
import type { AcceptedPoint } from './pressureEngine';

export type BrushId = 'inkPen' | 'monoline' | 'pencil' | 'marker' | 'paint' | 'airbrush';

export interface BrushSpec {
  id: BrushId;
  label: string;
  defaultAlpha: number;
  thinning: number;
  smoothing: number;
  streamline: number;
  stampBased: boolean;
}

export const BRUSH_SPECS: Record<BrushId, BrushSpec> = {
  inkPen: {
    id: 'inkPen',
    label: 'Ink Pen',
    defaultAlpha: 1,
    thinning: 0.78,
    smoothing: 0.55,
    streamline: 0.55,
    stampBased: false,
  },
  monoline: {
    id: 'monoline',
    label: 'Monoline',
    defaultAlpha: 1,
    thinning: 0,
    smoothing: 0.6,
    streamline: 0.6,
    stampBased: false,
  },
  pencil: {
    id: 'pencil',
    label: 'Pencil',
    defaultAlpha: 0.82,
    thinning: 0.45,
    smoothing: 0.4,
    streamline: 0.35,
    stampBased: true,
  },
  marker: {
    id: 'marker',
    label: 'Marker',
    defaultAlpha: 0.34,
    thinning: 0,
    smoothing: 0.5,
    streamline: 0.5,
    stampBased: false,
  },
  paint: {
    id: 'paint',
    label: 'Paint',
    defaultAlpha: 0.9,
    thinning: 0.5,
    smoothing: 0.6,
    streamline: 0.6,
    stampBased: true,
  },
  airbrush: {
    id: 'airbrush',
    label: 'Airbrush',
    defaultAlpha: 0.45,
    thinning: 0.2,
    smoothing: 0.6,
    streamline: 0.5,
    stampBased: true,
  },
};

/**
 * Stamp-based rendering for textured brushes (pencil, paint, airbrush) with tilt support.
 */
export function renderStampBrush(
  ctx: CanvasRenderingContext2D,
  points: AcceptedPoint[],
  color: string,
  size: number,
  brush: BrushId,
  baseOpacity = 1
) {
  if (points.length === 0) return;
  const spec = BRUSH_SPECS[brush];
  ctx.save();
  ctx.fillStyle = color;

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const prev = i > 0 ? points[i - 1] : p;
    const dx = p.x - prev.x;
    const dy = p.y - prev.y;
    const dist = Math.hypot(dx, dy);
    const step = Math.max(1.5, size * 0.45);
    const steps = Math.max(1, Math.ceil(dist / step));
    const tiltMag = Math.min(1, Math.hypot(p.tiltX || 0, p.tiltY || 0) / 90);

    for (let s = 0; s < steps; s++) {
      const t = steps === 1 ? 1 : s / steps;
      const sx = prev.x + dx * t;
      const sy = prev.y + dy * t;
      const pressure = p.pressure || 0.5;

      if (brush === 'pencil') {
        // Textured graphite grain + soft core with strong pressure response
        const baseR = Math.max(0.6, size * (0.35 + pressure * 0.95) * (1 + tiltMag * 0.75));
        ctx.globalAlpha = baseOpacity * spec.defaultAlpha * (0.2 + pressure * 0.62);
        ctx.beginPath();
        ctx.arc(sx, sy, baseR * 0.75, 0, Math.PI * 2);
        ctx.fill();

        // Deterministic micro-grain stipples around the stroke for paper-tooth texture
        const seed = Math.sin(sx * 12.9898 + sy * 78.233) * 43758.5453;
        const frac1 = seed - Math.floor(seed);
        const frac2 = (seed * 1.7) - Math.floor(seed * 1.7);
        const spread = baseR * 1.6;
        ctx.globalAlpha = baseOpacity * 0.28;
        ctx.beginPath();
        ctx.arc(sx + (frac1 - 0.5) * spread, sy + (frac2 - 0.5) * spread, Math.max(0.5, baseR * 0.42), 0, Math.PI * 2);
        ctx.arc(sx - (frac2 - 0.5) * spread, sy + (frac1 - 0.5) * spread, Math.max(0.45, baseR * 0.35), 0, Math.PI * 2);
        ctx.fill();
      } else if (brush === 'paint') {
        // Wide multi-bristle paint ribbon (distinct from crisp Ink Pen)
        const radius = Math.max(2.2, size * (1.45 + pressure * 1.35));
        const angle = Math.atan2(dy, dx) || (p.tiltX || 0) * 0.02;
        const nx = -Math.sin(angle);
        const ny = Math.cos(angle);
        ctx.globalAlpha = baseOpacity * 0.22 * (0.6 + pressure * 0.4);
        for (let b = -2; b <= 2; b++) {
          const offset = b * radius * 0.36;
          ctx.beginPath();
          ctx.ellipse(sx + nx * offset, sy + ny * offset, radius * 0.85, radius * 0.55, angle, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (brush === 'airbrush') {
        const radius = Math.max(4, size * (2.2 + pressure * 2.4));
        const grad = ctx.createRadialGradient(sx, sy, 0, sx, sy, radius);
        grad.addColorStop(0, color);
        grad.addColorStop(1, 'transparent');
        ctx.globalAlpha = baseOpacity * spec.defaultAlpha * 0.22 * (0.4 + pressure * 0.6);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(sx, sy, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  ctx.restore();
}

/**
 * Vector stroke rendering via perfect-freehand for inkPen & marker.
 */
export function buildVectorBrushPath2D(
  points: AcceptedPoint[],
  size: number,
  brush: BrushId
): Path2D | null {
  const spec = BRUSH_SPECS[brush] || BRUSH_SPECS.inkPen;
  const strokeSize = brush === 'marker' ? size * 6.5 : size * 2;
  const stroke = getStroke(
    points.map((p) => [p.x, p.y, p.pressure || 0.5]),
    {
      size: strokeSize,
      thinning: spec.thinning,
      smoothing: spec.smoothing,
      streamline: spec.streamline,
      simulatePressure: false,
    }
  );
  if (stroke.length === 0) return null;

  const path2d = new Path2D();
  path2d.moveTo(stroke[0][0], stroke[0][1]);
  for (let i = 1; i < stroke.length; i++) {
    path2d.lineTo(stroke[i][0], stroke[i][1]);
  }
  path2d.closePath();
  return path2d;
}
