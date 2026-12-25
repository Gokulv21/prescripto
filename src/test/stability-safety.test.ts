import { describe, it, expect } from 'vitest';
import {
  saveDraftIDB,
  loadDraftIDB,
  deleteDraftIDB,
  pruneExpiredDraftsIDB,
  DRAFT_TTL_MS,
} from '@/lib/draftStorage';
import { isAppointmentSchemaMissing } from '@/lib/appointmentService';
import { isBillingSchemaMissing } from '@/lib/billingService';
import { isScribbleEraseGesture } from '@/lib/canvas/quickShape';
import { computePointMetrics } from '@/lib/canvas/pressureEngine';

describe('Stability & Safety Regression Tests', () => {
  describe('draftStorage graceful fallback', () => {
    it('returns false/null and never throws when IndexedDB is unavailable', async () => {
      const saved = await saveDraftIDB('draft_test_1', { diagnosis: 'FEVER', timestamp: Date.now() });
      const loaded = await loadDraftIDB('draft_test_1');
      await expect(deleteDraftIDB('draft_test_1')).resolves.toBeUndefined();
      await expect(pruneExpiredDraftsIDB(DRAFT_TTL_MS)).resolves.toBeUndefined();
      expect(typeof saved).toBe('boolean');
      expect(loaded === null || typeof loaded === 'object').toBe(true);
    });
  });

  describe('schema-missing detectors never false-positive on transient errors', () => {
    const transientErrors = [
      { message: 'Failed to fetch' },
      { message: 'NetworkError when attempting to fetch resource' },
      { message: 'JWT expired', code: 'PGRST301' },
      { message: 'permission denied for table clinic_appointments', code: '42501' },
      { message: 'timeout' },
      null,
      undefined,
    ];

    it('isAppointmentSchemaMissing only flags real missing-table errors', () => {
      for (const err of transientErrors) {
        expect(isAppointmentSchemaMissing(err)).toBe(false);
      }
      expect(isAppointmentSchemaMissing({ code: '42P01', message: 'relation "clinic_appointments" does not exist' })).toBe(true);
      expect(isAppointmentSchemaMissing({ code: 'PGRST205', message: 'Could not find the table' })).toBe(true);
    });

    it('isBillingSchemaMissing only flags real missing-table errors', () => {
      for (const err of transientErrors) {
        expect(isBillingSchemaMissing(err)).toBe(false);
      }
      expect(isBillingSchemaMissing({ code: '42P01', message: 'relation "clinic_bills" does not exist' })).toBe(true);
      expect(isBillingSchemaMissing({ code: 'PGRST205', message: 'Could not find the table' })).toBe(true);
    });
  });

  describe('canvas helpers handle malformed inputs safely', () => {
    it('isScribbleEraseGesture returns false for empty or short strokes', () => {
      expect(isScribbleEraseGesture([])).toBe(false);
      expect(isScribbleEraseGesture([{ x: 0.1, y: 0.1 }])).toBe(false);
    });

    it('computePointMetrics produces finite pressure for stylus and mouse fallback', () => {
      const m1 = computePointMetrics(
        { x: 10, y: 20, pressure: 0.5, tiltX: 0, tiltY: 0, t: 100, pointerType: 'mouse' },
        null,
        { curve: 'linear', brushId: 'inkPen', stabilisation: 0.3 }
      );
      expect(Number.isFinite(m1.pressure)).toBe(true);
      expect(m1.pressure).toBeGreaterThan(0);
      expect(m1.pressure).toBeLessThanOrEqual(1);

      const m2 = computePointMetrics(
        { x: 15, y: 25, pressure: 0.8, tiltX: 10, tiltY: 5, t: 116, pointerType: 'pen' },
        { x: 10, y: 20, pressure: 0.5, tiltX: 0, tiltY: 0, t: 100, pointerType: 'pen' },
        { curve: 'firm', brushId: 'pencil', stabilisation: 0.4 }
      );
      expect(Number.isFinite(m2.pressure)).toBe(true);
      expect(Number.isFinite(m2.x)).toBe(true);
      expect(Number.isFinite(m2.y)).toBe(true);
    });
  });
});
