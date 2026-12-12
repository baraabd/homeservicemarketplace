import type { ProviderOnboardingIssue } from '@homeservicemarketplace/contracts';
import {
  deferredStepViews,
  isRequiredOnboardingDeferral,
  remainingDeferredData,
  submissionActionIssues,
  validateDeferredData,
} from './onboarding-deferral.policy';

const HOURS = {
  availability: [{ dayOfWeek: 1, startMinute: 540, endMinute: 1020 }],
  timezone: 'Asia/Damascus',
};
const BIO = 'An experienced electrician providing careful repairs and installation.';

describe('technical deferral admission and retained-data boundary', () => {
  it('does not turn optional photos or additional information into approval requirements', () => {
    expect(isRequiredOnboardingDeferral({ taskId: 'PORTFOLIO', pendingData: null })).toBe(false);
    expect(
      isRequiredOnboardingDeferral({
        taskId: 'PUBLIC_PROFILE',
        pendingData: { additionalInformation: 'Call first' },
      }),
    ).toBe(false);
    expect(
      isRequiredOnboardingDeferral({ taskId: 'PUBLIC_PROFILE', pendingData: { bio: BIO } }),
    ).toBe(true);
    expect(isRequiredOnboardingDeferral({ taskId: 'WORKING_HOURS', pendingData: HOURS })).toBe(
      true,
    );
  });
  it('does not drop other retained fields when only part of a public draft saves', () => {
    const pending = { bio: BIO, additionalInformation: 'Call before arrival' };
    const persisted = { headline: 'Electrician', bio: BIO, additionalInformation: null };
    expect(remainingDeferredData('PUBLIC_PROFILE', pending, { bio: BIO }, persisted)).toEqual({
      additionalInformation: pending.additionalInformation,
    });
    expect(
      remainingDeferredData(
        'PUBLIC_PROFILE',
        pending,
        { bio: 'short' },
        { ...persisted, bio: 'short' },
      ),
    ).toEqual(pending);
    expect(
      remainingDeferredData('WORKING_HOURS', HOURS, { timezone: 'Asia/Damascus' }, persisted),
    ).toEqual(HOURS);
    expect(remainingDeferredData('WORKING_HOURS', HOURS, HOURS, persisted)).toBeNull();
  });
  it('retains a valid unapplied schedule without changing its values', () => {
    expect(validateDeferredData('WORKING_HOURS', HOURS)).toEqual(HOURS);
  });

  it.each([
    null,
    {},
    { ...HOURS, timezone: 'Not/A_Timezone' },
    { ...HOURS, availability: [] },
    { ...HOURS, availability: [{ dayOfWeek: 1, startMinute: 1020, endMinute: 540 }] },
    { ...HOURS, availability: [...HOURS.availability, ...HOURS.availability] },
    { ...HOURS, availability: [{ ...HOURS.availability[0], dayOfWeek: 1.5 }] },
    { ...HOURS, acceptedConsentVersion: 'forged' },
    { ...HOURS, availability: [{ ...HOURS.availability[0], userId: 'other-provider' }] },
  ])('refuses malformed, overlapping or cross-step hours: %j', (value) => {
    expect(() => validateDeferredData('WORKING_HOURS', value)).toThrow();
  });

  it.each([
    { bio: 'short' },
    { headline: 'x' },
    { headline: 'x'.repeat(61) },
    { bio: BIO, profileImageUrl: 'https://private.example' },
    { bio: BIO, phoneVerified: true },
    { bio: 'x'.repeat(2001) },
    [],
    null,
  ])('refuses invalid public values and identity or privilege fields: %j', (value) => {
    expect(() => validateDeferredData('PUBLIC_PROFILE', value)).toThrow();
  });

  it('keeps the minimum valid public values and never accepts file bytes or signed URLs', () => {
    expect(validateDeferredData('PUBLIC_PROFILE', { bio: ` ${BIO} ` })).toEqual({ bio: BIO });
    expect(validateDeferredData('PORTFOLIO', undefined)).toBeNull();
    expect(() => validateDeferredData('PORTFOLIO', { file: 'base64' })).toThrow();
    expect(() =>
      validateDeferredData('PORTFOLIO', { uploadUrl: 'https://bucket.test?sig=secret' }),
    ).toThrow();
  });

  it('constructs public pending data only from the three explicitly supported fields', () => {
    const data = validateDeferredData('PUBLIC_PROFILE', {
      headline: ' Electrician ',
      bio: ` ${BIO} `,
      additionalInformation: ' Call first ',
    });
    expect(data).toEqual({
      headline: 'Electrician',
      bio: BIO,
      additionalInformation: 'Call first',
    });
    expect(Object.getPrototypeOf(data)).toBe(Object.prototype);
  });

  it.each([
    JSON.parse('{"__proto__":{"privileged":true}}'),
    JSON.parse('{"constructor":{"prototype":{"privileged":true}}}'),
    JSON.parse('{"prototype":{"privileged":true}}'),
  ])('refuses remote property-injection keys before retaining any values', (injected) => {
    expect(() => validateDeferredData('PUBLIC_PROFILE', { bio: BIO, ...injected })).toThrow();
    expect(Object.hasOwn(Object.prototype, 'privileged')).toBe(false);
  });

  it('does not drop an unwritten public field declared as undefined by the DTO', () => {
    expect(
      remainingDeferredData(
        'PUBLIC_PROFILE',
        { headline: 'Electrician', bio: BIO, additionalInformation: 'Call first' },
        { headline: undefined, bio: BIO, additionalInformation: undefined },
        { headline: 'Electrician', bio: BIO, additionalInformation: null },
      ),
    ).toEqual({ headline: 'Electrician', additionalInformation: 'Call first' });
  });

  it('changes only admission for a validated retained value; identity, consent and unrelated missing inputs still block', () => {
    const issues: ProviderOnboardingIssue[] = [
      { field: 'availability', code: 'REQUIRED' },
      { field: 'bio', code: 'TOO_SHORT' },
      { field: 'headline', code: 'REQUIRED' },
      { field: 'contactVerified', code: 'UNVERIFIED' },
      { field: 'phoneNumber', code: 'NOT_VERIFIED' },
      { field: 'consent', code: 'REQUIRED' },
      { field: 'serviceAreaCity', code: 'REQUIRED' },
      { field: 'yearsOfExperience', code: 'OUT_OF_RANGE' },
    ];
    const retained = [
      {
        taskId: 'WORKING_HOURS' as const,
        pendingData: validateDeferredData('WORKING_HOURS', HOURS),
      },
      {
        taskId: 'PUBLIC_PROFILE' as const,
        pendingData: validateDeferredData('PUBLIC_PROFILE', { bio: BIO }),
      },
    ];
    expect(submissionActionIssues(issues, retained)).toEqual(issues.slice(2));
    expect(issues).toHaveLength(8);
    expect(submissionActionIssues(issues, [{ taskId: 'PORTFOLIO', pendingData: null }])).toEqual(
      issues,
    );
    expect(
      submissionActionIssues(issues, [{ taskId: 'WORKING_HOURS', pendingData: null }]),
    ).toEqual(issues);
  });

  it('projects only active known tasks with retained data kept separate from completion', () => {
    const row = {
      id: 'defer1',
      incidentId: 'incident1',
      taskId: 'WORKING_HOURS',
      pendingData: HOURS,
      createdAt: new Date('2026-12-12T06:00:00Z'),
    };
    expect(
      deferredStepViews([
        row,
        { ...row, id: 'resolved', resolvedAt: new Date() },
        { ...row, taskId: 'CONSENT' },
      ]),
    ).toEqual([
      {
        id: 'defer1',
        incidentId: 'incident1',
        taskId: 'WORKING_HOURS',
        pendingData: HOURS,
        createdAt: '2026-12-12T06:00:00.000Z',
      },
    ]);
  });
});
