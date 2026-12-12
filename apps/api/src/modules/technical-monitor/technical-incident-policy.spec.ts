import {
  canDeferFromOccurrence,
  sanitizeFailure,
  sanitizeIncidentNote,
  sanitizeIncidentRoute,
} from './technical-incident-policy';

describe('technical incident privacy and deferral policy', () => {
  it('keeps only static route vocabulary and strips search, fragments and arbitrary identifiers', () => {
    expect(
      sanitizeIncidentRoute(
        '/v1/me/provider/portfolio/person@example.com/media?token=sensitive#secret',
      ),
    ).toBe('/v1/me/provider/portfolio/:id/media');
    expect(sanitizeIncidentRoute('/v1/unknown-customer-secret/12345')).toBe('/v1/:id/:id');
  });
  it.each([
    'chrome-extension://id/classifier.js',
    '/classifier.js',
    '/content.js',
    '//untrusted.example',
    'https://other.example/a',
  ])('rejects non-application source %s', (route) =>
    expect(sanitizeIncidentRoute(route)).toBeNull(),
  );
  it('never sends monitoring failures back into the monitor', () => {
    expect(
      sanitizeFailure({
        source: 'SERVER',
        code: 'INTERNAL_ERROR',
        route: '/v1/technical/incidents/report',
      }),
    ).toBeNull();
  });
  it('allows only known codes, steps, operations, trace identities and source-bound diagnostics', () => {
    const safe = sanitizeFailure({
      source: 'FRONTEND',
      code: 'raw database secret',
      route: '/v1/media/presigned-url',
      requestId: 'unsafe\nvalue',
      onboardingStep: 'arbitrary text',
      operation: 'request password',
      release: 'https://secret',
      statusCode: 401,
      diagnosticCode: 'MEDIA_STORAGE_MISCONFIGURED',
    });
    expect(safe).toMatchObject({
      code: 'INTERNAL_ERROR',
      operation: null,
      requestId: null,
      onboardingStep: null,
      release: null,
      statusCode: null,
      diagnosticCode: null,
    });
    expect(JSON.stringify(safe)).not.toContain('secret');
  });
  it('groups the browser and server reports by route/code and suppresses duplicate requests per actor', () => {
    const input = {
      code: 'DEPENDENCY_UNAVAILABLE',
      route: '/v1/media/presigned-url',
      requestId: 'req-1',
      actorUserId: 'user-1',
    };
    const a = sanitizeFailure({ ...input, source: 'SERVER' })!;
    const b = sanitizeFailure({ ...input, source: 'FRONTEND', onboardingStep: 'PORTFOLIO' })!;
    expect(a.fingerprint).toBe(b.fingerprint);
    expect(a.eventKey).toBe(b.eventKey);
    expect(
      sanitizeFailure({ ...input, source: 'FRONTEND', actorUserId: 'other' })!.eventKey,
    ).not.toBe(a.eventKey);
    expect(b.priority).toBe('CRITICAL');
  });
  it('redacts common secrets and contact information from bounded staff notes', () => {
    const safe = sanitizeIncidentNote(
      'Bearer sensitive-value password=hunter2 token=abcdef name@example.com +46700123456 https://example.com?secret=value',
    );
    for (const value of [
      'sensitive-value',
      'hunter2',
      'abcdef',
      'name@example.com',
      '+46700123456',
      'example.com',
    ])
      expect(safe).not.toContain(value);
    expect(sanitizeIncidentNote('x'.repeat(1200))).toHaveLength(1000);
  });
  const server = {
    source: 'SERVER',
    statusCode: 503,
    onboardingStep: 'AVAILABILITY',
    operation: null,
  };
  it('requires server proof on the exact working-hours route', () => {
    expect(
      canDeferFromOccurrence(
        'WORKING_HOURS',
        server,
        '/v1/me/provider/onboarding/steps/AVAILABILITY',
        'DEPENDENCY_UNAVAILABLE',
      ),
    ).toBe(true);
    expect(
      canDeferFromOccurrence(
        'WORKING_HOURS',
        server,
        '/v1/media/presigned-url',
        'DEPENDENCY_UNAVAILABLE',
      ),
    ).toBe(false);
    expect(
      canDeferFromOccurrence(
        'WORKING_HOURS',
        { ...server, source: 'FRONTEND' },
        '/v1/me/provider/onboarding/steps/AVAILABILITY',
        'DEPENDENCY_UNAVAILABLE',
      ),
    ).toBe(false);
  });
  it('allows an optional portfolio reminder for upload network failures but never identity/legal/auth waivers', () => {
    const network = {
      source: 'FRONTEND',
      statusCode: null,
      onboardingStep: 'PORTFOLIO',
      operation: 'portfolio_upload',
    };
    expect(
      canDeferFromOccurrence('PORTFOLIO', network, '/v1/media/presigned-url', 'NETWORK_ERROR'),
    ).toBe(true);
    expect(
      canDeferFromOccurrence(
        'PORTFOLIO',
        { ...network, statusCode: 503 },
        '/v1/media/uploads/:id',
        'DEPENDENCY_UNAVAILABLE',
      ),
    ).toBe(true);
    for (const task of [
      'IDENTITY',
      'CONSENT',
      'BASIC_INFO',
      'WORK_AREA',
      'SERVICES',
      'REVIEW_SUBMISSION',
    ])
      expect(
        canDeferFromOccurrence(
          task,
          server,
          '/v1/me/provider/onboarding/steps/AVAILABILITY',
          'DEPENDENCY_UNAVAILABLE',
        ),
      ).toBe(false);
    expect(
      canDeferFromOccurrence(
        'PORTFOLIO',
        { ...network, statusCode: 403 },
        '/v1/media/uploads/:id',
        'DEPENDENCY_UNAVAILABLE',
      ),
    ).toBe(false);
  });
});
