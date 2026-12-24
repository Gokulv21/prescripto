export type PressureCurveMode = 'soft' | 'linear' | 'firm';

export interface AcceptedPoint {
  x: number;
  y: number;
  pressure: number;
  tiltX?: number;
  tiltY?: number;
  t?: number;
}

/**
 * Applies the user-selected global pressure response curve.
 */
export function applyPressureCurve(raw: number, curve: PressureCurveMode): number {
  const clamped = Math.max(0.05, Math.min(1, raw));
  if (curve === 'soft') {
    return Math.pow(clamped, 0.65);
  }
  if (curve === 'firm') {
    return Math.pow(clamped, 1.55);
  }
  return clamped;
}

/**
 * Computes pressure + tilt from an accepted pointer event, falling back to
 * velocity-based simulated pressure for mouse or non-pressure styluses.
 */
export function computePointMetrics(params: {
  x: number;
  y: number;
  rawPressure: number;
  tiltX?: number;
  tiltY?: number;
  timestamp: number;
  prevPoint?: { x: number; y: number; t?: number; pressure?: number };
  curve: PressureCurveMode;
  stabilisation: number; // 0..100
}): AcceptedPoint {
  const {
    x,
    y,
    rawPressure,
    tiltX = 0,
    tiltY = 0,
    timestamp,
    prevPoint,
    curve,
    stabilisation,
  } = params;

  let outX = x;
  let outY = y;

  // Exponential moving average stabilisation
  if (prevPoint && stabilisation > 0) {
    const alpha = Math.max(0.18, 1 - (stabilisation / 100) * 0.78);
    outX = prevPoint.x + (x - prevPoint.x) * alpha;
    outY = prevPoint.y + (y - prevPoint.y) * alpha;
  }

  let speedPressure = 0.58;
  if (prevPoint && typeof prevPoint.t === 'number') {
    const dt = Math.max(1, timestamp - prevPoint.t);
    const dist = Math.hypot(outX - prevPoint.x, outY - prevPoint.y);
    const velocity = dist / dt;
    // Clear dynamic pressure range from speed (slow = thick/firm, fast = thin/light)
    speedPressure = Math.max(0.14, Math.min(0.96, 0.88 - velocity * 42));
  }

  const hasHardwarePressure =
    typeof rawPressure === 'number' && rawPressure > 0 && rawPressure !== 0.5;

  const base = hasHardwarePressure
    ? rawPressure * 0.85 + speedPressure * 0.15
    : speedPressure;

  const curved = applyPressureCurve(base, curve);
  const tiltMag = Math.min(1, Math.hypot(tiltX, tiltY) / 90);
  const finalPressure = Math.max(0.1, Math.min(1, curved + tiltMag * 0.12));

  return {
    x: outX,
    y: outY,
    pressure: finalPressure,
    tiltX,
    tiltY,
    t: timestamp,
  };
}
