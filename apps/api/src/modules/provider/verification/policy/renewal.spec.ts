import { isRenewalCase, renewalPhase, type RenewalHistory } from './renewal';

type Case = RenewalHistory[number];

function expired(outcome: Case['decisions'][number]['outcome'] | null): Case {
  return { id: 'expired', state: 'EXPIRED', decisions: outcome ? [{ outcome }] : [] };
}

const fresh = (state: Case['state']): Case => ({ id: 'new', state, decisions: [] });

describe('renewal history', () => {
  it.each(['EXPIRED', 'REVERIFY_REQUIRED'] as const)(
    'follows a %s decision only until closure',
    (outcome) => {
      const old = expired(outcome);
      expect(renewalPhase([old])).toBe('REQUIRED');
      expect(isRenewalCase(old.id, [old])).toBe(false);
      for (const state of ['DRAFT', 'ACTION_REQUIRED'] as const) {
        expect(renewalPhase([fresh(state), old])).toBe('IN_PROGRESS');
      }
      for (const state of ['SUBMITTED', 'IN_REVIEW'] as const) {
        expect(renewalPhase([fresh(state), old])).toBe('PENDING');
      }
      for (const state of ['VERIFIED', 'REJECTED'] as const) {
        const pair = [fresh(state), old];
        expect(isRenewalCase('new', pair)).toBe(true);
        expect(isRenewalCase('expired', pair)).toBe(false);
        expect(renewalPhase(pair)).toBeNull();
      }
    },
  );

  it.each(['REVOKED', 'REJECTED', 'APPROVED', null] as const)(
    'never turns %s into permission',
    (outcome) => {
      const old = expired(outcome);
      expect(renewalPhase([old])).toBeNull();
      expect(renewalPhase([fresh('DRAFT'), old])).toBeNull();
      expect(isRenewalCase('new', [fresh('DRAFT'), old])).toBe(false);
    },
  );

  it('does not infer renewal from unrelated, missing or non-adjacent history', () => {
    expect(renewalPhase(undefined)).toBeNull();
    expect(renewalPhase([])).toBeNull();
    expect(renewalPhase([fresh('DRAFT')])).toBeNull();
    expect(renewalPhase([fresh('DRAFT'), fresh('REJECTED'), expired('EXPIRED')])).toBeNull();
    expect(isRenewalCase('other', [fresh('IN_REVIEW'), expired('EXPIRED')])).toBe(false);
  });
});
