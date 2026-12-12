import { describe, expect, it } from 'vitest';
import {
  reconciliationIdempotencyKey,
  reconciliationUtc,
  validReconciliationReason,
  validReconciliationReference,
} from './reconciliation.forms';
import {
  RECONCILIATION_ACTION_LABELS,
  RECONCILIATION_COPY,
  RECONCILIATION_PROPOSAL_LABELS,
  RECONCILIATION_STATE_LABELS,
} from './reconciliation.copy';

describe('reconciliation input boundaries and bilingual copy', () => {
  it('interprets operator-labelled UTC independently of browser timezone', () => {
    expect(reconciliationUtc('2026-10-25T02:30')).toBe('2026-10-25T02:30:00.000Z');
    expect(reconciliationUtc('2026-12-11T12:15:31')).toBe('2026-12-11T12:15:31.000Z');
    for (const invalid of [
      '2026-02-30T12:00',
      '2026-12-11T24:00',
      '2026-12-11T12:00:00.5',
      '2026-12-11T12:00Z',
      '',
    ])
      expect(reconciliationUtc(invalid)).toBeNull();
  });
  it('keeps reference and reason input inside the frozen server contract', () => {
    expect(validReconciliationReason('SOURCE_CHECKED')).toBe(true);
    expect(validReconciliationReason('low case')).toBe(false);
    expect(validReconciliationReason('A'.repeat(65))).toBe(false);
    expect(validReconciliationReference('transaction_01')).toBe(true);
    expect(validReconciliationReference('../private')).toBe(false);
    expect(reconciliationIdempotencyKey()).toMatch(/^[A-Za-z0-9_-]{16,128}$/u);
  });
  it('has complete language parity and distinguishes comparison from money movement', () => {
    for (const copy of [
      RECONCILIATION_COPY,
      RECONCILIATION_ACTION_LABELS,
      RECONCILIATION_PROPOSAL_LABELS,
      RECONCILIATION_STATE_LABELS,
    ]) {
      expect(Object.keys(copy.en).sort()).toEqual(Object.keys(copy.ar).sort());
      for (const text of Object.values(copy.ar)) expect(text.trim()).not.toBe('');
    }
    expect(RECONCILIATION_COPY.en.runAccepted).toContain('not yet');
    expect(RECONCILIATION_COPY.en.notMoneyMovement).toContain('does not send money');
  });
});
