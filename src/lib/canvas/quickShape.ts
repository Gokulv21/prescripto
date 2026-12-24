import type { AcceptedPoint } from './pressureEngine';

export type RecognizedShape =
  | { kind: 'line'; points: AcceptedPoint[] }
  | { kind: 'circle'; points: AcceptedPoint[] }
  | { kind: 'rect'; points: AcceptedPoint[] }
  | { kind: 'triangle'; points: AcceptedPoint[] }
  | { kind: 'arrow'; points: AcceptedPoint[] }
  | { kind: 'heart'; points: AcceptedPoint[] };

function getBBox(pts: AcceptedPoint[]) {
  let minX = pts[0].x, maxX = pts[0].x, minY = pts[0].y, maxY = pts[0].y;
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].x < minX) minX = pts[i].x;
    if (pts[i].x > maxX) maxX = pts[i].x;
    if (pts[i].y < minY) minY = pts[i].y;
    if (pts[i].y > maxY) maxY = pts[i].y;
  }
  return { minX, maxX, minY, maxY, w: maxX - minX, h: maxY - minY };
}

function getPathLength(pts: AcceptedPoint[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return len;
}

/**
 * Counts sharp direction-change corners along a resampled polyline.
 */
function findCorners(pts: AcceptedPoint[]): AcceptedPoint[] {
  if (pts.length < 6) return [];
  const step = Math.max(1, Math.floor(pts.length / 24));
  const sampled: AcceptedPoint[] = [];
  for (let i = 0; i < pts.length; i += step) sampled.push(pts[i]);
  if (sampled[sampled.length - 1] !== pts[pts.length - 1]) {
    sampled.push(pts[pts.length - 1]);
  }

  const corners: AcceptedPoint[] = [];
  for (let i = 1; i < sampled.length - 1; i++) {
    const a = sampled[i - 1];
    const b = sampled[i];
    const c = sampled[i + 1];
    const v1x = b.x - a.x, v1y = b.y - a.y;
    const v2x = c.x - b.x, v2y = c.y - b.y;
    const m1 = Math.hypot(v1x, v1y);
    const m2 = Math.hypot(v2x, v2y);
    if (m1 < 0.004 || m2 < 0.004) continue;
    const cos = (v1x * v2x + v1y * v2y) / (m1 * m2);
    if (cos < 0.55) {
      corners.push(b);
    }
  }
  return corners;
}

/**
 * Recognizes rough hand-drawn shapes when held still (Apple Notes QuickShape style):
 * supports Circle/Ellipse, Rectangle/Square, Triangle, Arrow, and Straight Line.
 */
export function recognizeQuickShape(pts: AcceptedPoint[], aspectRatio = 1.65): RecognizedShape | null {
  if (pts.length < 6) return null;
  const { minX, maxX, minY, maxY, w, h } = getBBox(pts);
  const wPx = w;
  const hPx = h * aspectRatio;
  const diag = Math.hypot(wPx, hPx);
  if (diag < 0.03) return null;

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const first = pts[0];
  const last = pts[pts.length - 1];
  const endDist = Math.hypot(last.x - first.x, (last.y - first.y) * aspectRatio);
  const pathLen = getPathLength(pts);

  // Closed shape check (Circle, Rect, Triangle, Heart)
  if (endDist <= Math.max(0.055, diag * 0.36) && pathLen > diag * 1.4) {
    // Heart heuristic: upper half has a center dip (two lobes) and lower half tapers to a single bottom tip
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;
    const upperCenterDip = pts.some(
      (p) => Math.abs(p.x - midX) < w * 0.16 && p.y > minY + h * 0.12 && p.y < midY
    );
    const upperSidePeak = pts.some(
      (p) => Math.abs(p.x - midX) > w * 0.22 && p.y < minY + h * 0.25
    );
    const bottomTipCount = pts.filter(
      (p) => p.y > maxY - h * 0.18 && Math.abs(p.x - midX) < w * 0.22
    ).length;
    if (upperCenterDip && upperSidePeak && bottomTipCount > 0) {
      return {
        kind: 'heart',
        points: [
          { x: minX, y: minY, pressure: 0.5 },
          { x: maxX, y: maxY, pressure: 0.5 },
        ],
      };
    }

    const corners = findCorners(pts);
    // Triangle: typically 2-3 interior sharp corners + closure corner
    if (corners.length >= 2 && corners.length <= 3) {
      const top = pts.reduce((best, p) => (p.y < best.y ? p : best), pts[0]);
      const bl = { x: minX, y: maxY, pressure: 0.5 };
      const br = { x: maxX, y: maxY, pressure: 0.5 };
      const isInverted = top.y > (minY + maxY) / 2;
      if (isInverted) {
        const bottom = pts.reduce((best, p) => (p.y > best.y ? p : best), pts[0]);
        return {
          kind: 'triangle',
          points: [
            { x: minX, y: minY, pressure: 0.5 },
            { x: maxX, y: minY, pressure: 0.5 },
            { x: bottom.x, y: maxY, pressure: 0.5 },
          ],
        };
      }
      return {
        kind: 'triangle',
        points: [
          { x: (minX + maxX) / 2, y: minY, pressure: 0.5 },
          br,
          bl,
        ],
      };
    }

    // Check rectangularity: points hugging bbox edges vs ellipse perimeter
    let edgeHuggers = 0;
    const tol = Math.max(0.012, diag * 0.12);
    for (const p of pts) {
      if (
        Math.abs(p.x - minX) < tol ||
        Math.abs(p.x - maxX) < tol ||
        Math.abs(p.y - minY) < tol ||
        Math.abs(p.y - maxY) < tol
      ) {
        edgeHuggers++;
      }
    }
    const rectRatio = edgeHuggers / pts.length;

    const isRoughlyEqualSides = Math.min(wPx, hPx) / Math.max(0.001, Math.max(wPx, hPx)) >= 0.72;
    const avgSide = (wPx + hPx) / 2;
    const halfW = isRoughlyEqualSides ? avgSide / 2 : w / 2;
    const halfH = isRoughlyEqualSides ? (avgSide / aspectRatio) / 2 : h / 2;

    if (rectRatio > 0.72 || corners.length >= 4) {
      return {
        kind: 'rect',
        points: [
          { x: cx - halfW, y: cy - halfH, pressure: 0.5 },
          { x: cx + halfW, y: cy + halfH, pressure: 0.5 },
        ],
      };
    }

    return {
      kind: 'circle',
      points: [
        { x: cx - halfW, y: cy - halfH, pressure: 0.5 },
        { x: cx + halfW, y: cy + halfH, pressure: 0.5 },
      ],
    };
  }

  // Open stroke: check if there's an arrowhead hook at the end
  if (pts.length >= 10 && endDist >= 0.04) {
    const tailIdx = Math.floor(pts.length * 0.72);
    const tailPt = pts[tailIdx];
    const mainLen = Math.hypot(tailPt.x - first.x, tailPt.y - first.y);
    if (mainLen > endDist * 0.85 && pathLen > endDist * 1.28) {
      return {
        kind: 'arrow',
        points: [first, tailPt],
      };
    }
  }

  return {
    kind: 'line',
    points: [first, last],
  };
}

/**
 * Detects Apple Notes-style back-and-forth scribble-to-erase gestures.
 */
export function isScribbleEraseGesture(pts: AcceptedPoint[]): boolean {
  if (pts.length < 14) return false;
  const { w, h } = getBBox(pts);
  const diag = Math.hypot(w, h);
  if (diag < 0.025 || diag > 0.45) return false;

  const pathLen = getPathLength(pts);
  if (pathLen < diag * 2.8) return false;

  let xReversals = 0;
  let yReversals = 0;
  let lastDx = 0;
  let lastDy = 0;
  for (let i = 2; i < pts.length; i += 2) {
    const dx = pts[i].x - pts[i - 2].x;
    const dy = pts[i].y - pts[i - 2].y;
    if (Math.abs(dx) > 0.003) {
      if (lastDx !== 0 && Math.sign(dx) !== Math.sign(lastDx)) xReversals++;
      lastDx = dx;
    }
    if (Math.abs(dy) > 0.003) {
      if (lastDy !== 0 && Math.sign(dy) !== Math.sign(lastDy)) yReversals++;
      lastDy = dy;
    }
  }
  return xReversals >= 4 || yReversals >= 4;
}
