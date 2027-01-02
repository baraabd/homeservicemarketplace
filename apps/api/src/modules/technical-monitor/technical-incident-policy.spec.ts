import {
  canDeferFromOccurrence,
  normalizeTechnicalApplication,
  resolveTechnicalApplication,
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
    expect(
      sanitizeIncidentRoute('/v1/me/request-intakes/customer@example.test/assist?token=private'),
    ).toBe('/v1/me/request-intakes/:id/assist');
    expect(sanitizeIncidentRoute('/v1/me/request-intakes/templates')).toBe(
      '/v1/me/request-intakes/templates',
    );
    expect(sanitizeIncidentRoute('/v1/me/request-intakes/private-id/discard')).toBe(
      '/v1/me/request-intakes/:id/discard',
    );
    expect(
      sanitizeIncidentRoute('/v1/media/uploads/requests/private-owner/photo.jpg?sig=secret'),
    ).toBe('/v1/media/request-attachments/upload');
    expect(sanitizeIncidentRoute('/v1/media/request-attachments/finalize')).toBe(
      '/v1/media/request-attachments/finalize',
    );
  });
  it.each([
    ['/v1/tracking/resolve/private-campaign', '/v1/tracking/resolve/:id'],
    ['/v1/admin/tracking/leads/private-account', '/v1/admin/tracking/leads/:id'],
    ['/v1/admin/team/invite', '/v1/admin/team/invite'],
    ['/v1/admin/team/private-employee?reason=private', '/v1/admin/team/:id'],
    ['/v1/staff/work/receipts/private-receipt?token=private', '/v1/staff/work/receipts/:id'],
    ['/r/provider/private-campaign', '/r/provider/:id'],
    ['/v1/guest-funnel', '/v1/guest-funnel'],
    ['/v1/programs/offer', '/v1/programs/offer'],
    ['/v1/me/programs/claim', '/v1/me/programs/claim'],
    ['/v1/me/programs/ambassador', '/v1/me/programs/ambassador'],
    ['/v1/admin/programs/settings', '/v1/admin/programs/settings'],
    ['/v1/admin/programs/reconcile', '/v1/admin/programs/reconcile'],
    ['/v1/admin/programs/ambassadors/private-id', '/v1/admin/programs/ambassadors/:id'],
    ['/v1/admin/programs/referrals/private-id', '/v1/admin/programs/referrals/:id'],
    ['/v1/admin/programs/rewards/private-id', '/v1/admin/programs/rewards/:id'],
    ['/provider/profile/rewards', '/provider/profile/rewards'],
    ['/v1/me/account', '/v1/me/account'],
    ['/v1/me/push', '/v1/me/push'],
    ['/v1/me/push/unified?device=private', '/v1/me/push/unified'],
    ['/v1/me/notifications/mail-locale', '/v1/me/notifications/mail-locale'],
    ['/v1/mail/feedback/resend', '/v1/mail/feedback/resend'],
    ['/v1/mail/feedback/resend/owner@example.test', '/v1/mail/feedback/resend/:id'],
    ['/v1/auth/mobile/logout', '/v1/auth/mobile/logout'],
    ['/v1/provider/bookings/private-trip/location/stop', '/v1/provider/bookings/:id/location/stop'],
    [
      '/v1/me/conversations/private-room/messages/private-message/photo',
      '/v1/me/conversations/:id/messages/:id/photo',
    ],
    [
      '/v1/provider/conversations/private-room/messages/private-message/photo',
      '/v1/provider/conversations/:id/messages/:id/photo',
    ],
    [
      '/v1/admin/catalog/categories/private-category/archive',
      '/v1/admin/catalog/categories/:id/archive',
    ],
    ['/v1/admin/analytics/guest-funnel', '/v1/admin/analytics/guest-funnel'],
    ['/v1/admin/activity/access/chats/private-room', '/v1/admin/activity/access/chats/:id'],
    [
      '/v1/admin/activity/access/cases/private-case/notes',
      '/v1/admin/activity/access/cases/:id/notes',
    ],
    [
      '/v1/admin/activity/access/cases/private-case/pins',
      '/v1/admin/activity/access/cases/:id/pins',
    ],
    ['/v1/admin/marketplace/requests/private-request', '/v1/admin/marketplace/requests/:id'],
    ['/v1/admin/marketplace/bids/private-bid', '/v1/admin/marketplace/bids/:id'],
    ['/v1/admin/marketplace/bookings/private-booking', '/v1/admin/marketplace/bookings/:id'],
    ['/v1/admin/marketplace/private-kind/private-value', '/v1/admin/marketplace/:id/:id'],
    ['/v1/admin/verification/scan-settings', '/v1/admin/verification/scan-settings'],
    ['/v1/admin/verification/scan-settings/test', '/v1/admin/verification/scan-settings/test'],
    [
      '/v1/admin/verification/documents/private-document/manual-preview',
      '/v1/admin/verification/documents/:id/manual-preview',
    ],
    [
      '/v1/admin/verification/documents/private-document/manual-confirm',
      '/v1/admin/verification/documents/:id/manual-confirm',
    ],
    ['/v1/admin/dispute-workspaces/activation', '/v1/admin/dispute-workspaces/activation'],
    ['/v1/admin/support/tickets/private-ticket/escalate', '/v1/admin/support/tickets/:id/escalate'],
    [
      '/v1/admin/providers/private-provider/activity/unknown',
      '/v1/admin/providers/:id/activity/:id',
    ],
    [
      '/v1/admin/providers/private-provider/activity/conversations/private-room/messages',
      '/v1/admin/providers/:id/activity/conversations/:id/messages',
    ],
    ['/v1/admin/providers/stats/counts', '/v1/admin/providers/stats/counts'],
    ['/v1/admin/tracking/search-console', '/v1/admin/tracking/search-console'],
    ['/v1/neighborhood-pages/sitemap', '/v1/neighborhood-pages/sitemap'],
    [
      '/v1/neighborhood-pages/cities/aleppo/hamdaniya/electrical',
      '/v1/neighborhood-pages/cities/:id/:id/:id',
    ],
    ['/v1/neighborhoods/aleppo/hamdaniya', '/v1/neighborhoods/:id/:id'],
    ['/v1/admin/neighborhoods/private-page/decision', '/v1/admin/neighborhoods/:id/decision'],
    ['/v1/app/startup', '/v1/app/startup'],
  ])('keeps static operations and redacts identifiers in %s', (route, expected) => {
    expect(sanitizeIncidentRoute(route + '?query=private#hidden')).toBe(expected);
    expect(sanitizeIncidentRoute(expected)).toBe(expected);
  });
  it('strips the invite code from a professional invitation', () => {
    expect(sanitizeIncidentRoute('/provider/invitation?ref=ABCD123456FE')).toBe(
      '/provider/invitation',
    );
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
  it('separates runtime actions while retaining one incident for repetitions of the same action', () => {
    const base = {
      source: 'FRONTEND' as const,
      code: 'CLIENT_RUNTIME_ERROR',
      route: '/admin/users',
    };
    const load = sanitizeFailure({ ...base, operation: 'query_load' })!;
    const write = sanitizeFailure({ ...base, operation: 'mutation_execute' })!;
    expect(load.fingerprint).not.toEqual(write.fingerprint);
    expect(load.fingerprint).toEqual(
      sanitizeFailure({ ...base, operation: 'query_load', diagnostics: { line: 42 } })?.fingerprint,
    );
    expect(load.title).toContain('تحميل');
    expect(sanitizeFailure({ ...base, route: '/v1/technical/incidents/startup' })).toBeNull();
    expect(sanitizeFailure({ ...base, route: '/v1/technical/accounts/xyz' })).toMatchObject({
      route: '/v1/technical/accounts/:id',
      application: 'ADMIN',
    });
  });

  it.each([
    ['avatar_upload', '/v1/media/uploads/avatar'],
    ['reverse_geocode', '/location'],
    ['realtime_connection', '/realtime/connection'],
    ['request_media_upload', '/v1/media/presigned-url'],
    ['api_request', '/v1/me/provider/portfolio'],
  ])('does not use a %s failure as portfolio proof', (operation, route) => {
    const failure = {
      source: 'FRONTEND',
      statusCode: null,
      onboardingStep: 'PORTFOLIO',
      operation,
    };
    expect(canDeferFromOccurrence('PORTFOLIO', failure, route, 'NETWORK_ERROR')).toBe(false);
  });

  it.each([
    ['/v1/me/provider/onboarding/markets', 'MARKET_REGISTRY_MISSING'],
    ['/v1/me/provider/verification/case', 'NO_POLICY_IN_FORCE'],
  ])(
    'retains the onboarding diagnosis for %s only from trusted server events',
    (route, diagnosticCode) => {
      const event = { route, code: 'DEPENDENCY_UNAVAILABLE', statusCode: 503, diagnosticCode };
      expect(sanitizeFailure({ ...event, source: 'SERVER' })).toMatchObject({
        route,
        application: 'PROVIDER',
        diagnosticCode,
      });
      expect(sanitizeFailure({ ...event, source: 'FRONTEND' })?.diagnosticCode).toBeNull();
      expect(
        sanitizeFailure({
          ...event,
          source: 'SERVER',
          diagnosticCode: diagnosticCode + '_private',
        })?.diagnosticCode,
      ).toBeNull();
    },
  );

  it('allows only known codes, steps, operations, trace identities and source-bound diagnostics', () => {
    const safe = sanitizeFailure({
      source: 'FRONTEND',
      application: 'customer@example.test',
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
      application: 'UNKNOWN',
      operation: null,
      requestId: null,
      onboardingStep: null,
      release: null,
      statusCode: null,
      diagnosticCode: null,
    });
    expect(JSON.stringify(safe)).not.toContain('secret');
  });
  it.each([undefined, null, '', 'seeker', 'ADMIN, TECHNICAL', ['SEEKER'], { role: 'TECHNICAL' }])(
    'bounds malformed application hints and uses only an exact route fallback: %j',
    (value) => {
      expect(normalizeTechnicalApplication(value)).toBe('UNKNOWN');
      expect(resolveTechnicalApplication(value, '/v1/me/request-intakes/:id')).toBe('SEEKER');
      expect(resolveTechnicalApplication(value, '/v1/media/presigned-url')).toBe('UNKNOWN');
      expect(resolveTechnicalApplication(value, '/v1/unrecognized/provider')).toBe('UNKNOWN');
    },
  );
  it('keeps a known initiating UI separate from the destination API and infers only missing context', () => {
    expect(resolveTechnicalApplication('ADMIN', '/v1/me/request-intakes/:id')).toBe('ADMIN');
    expect(resolveTechnicalApplication(undefined, '/v1/me/provider/onboarding/draft')).toBe(
      'PROVIDER',
    );
    expect(resolveTechnicalApplication(undefined, '/v1/admin/dashboard')).toBe('ADMIN');
    expect(resolveTechnicalApplication(undefined, '/v1/technical/auth/login')).toBe('TECHNICAL');
    expect(resolveTechnicalApplication(undefined, '/v1/media/presigned-url', null, 'request')).toBe(
      'SEEKER',
    );
    expect(resolveTechnicalApplication(undefined, '/v1/media/presigned-url', null, 'avatar')).toBe(
      'UNKNOWN',
    );
  });
  it.each([
    ['POST', '/v1/me/request-intakes', 'request_intake_save', 'تعذر حفظ وصف الطلب'],
    ['PATCH', '/v1/me/request-intakes/private-id', 'request_intake_save', 'تعذر حفظ وصف الطلب'],
    [
      'POST',
      '/v1/me/request-intakes/private-id/assist',
      'request_intake_assist',
      'تعذر تشغيل المساعد الذكي للطلب',
    ],
    [
      'POST',
      '/v1/me/request-intakes/private-id/review',
      'request_intake_review',
      'تعذر مراجعة وصف الطلب',
    ],
    ['POST', '/v1/me/requests', 'request_publish', 'تعذر نشر طلب الخدمة'],
    [
      'POST',
      '/v1/media/request-attachments/finalize',
      'request_media_confirm',
      'تعذر تأكيد رفع صور الطلب',
    ],
    [
      'PUT',
      '/v1/media/uploads/requests/private-owner/file.jpg?sig=private',
      'request_media_upload',
      'تعذر رفع صور الطلب',
    ],
  ])('describes the actual %s %s operation', (method, route, operation, title) => {
    const safe = sanitizeFailure({
      source: 'SERVER',
      code: 'INTERNAL_ERROR',
      method,
      route,
      // The exact API route wins over an unrelated browser operation hint.
      operation: 'portfolio_upload',
    });
    expect(safe).toMatchObject({
      application: 'SEEKER',
      operation,
      title: `${title} · INTERNAL_ERROR`,
    });
    expect(JSON.stringify(safe)).not.toContain('private');
  });
  it('groups signed portfolio PUT failures without exposing a storage key and labels saves separately', () => {
    const failure = { code: 'DEPENDENCY_UNAVAILABLE', statusCode: 503 };
    const storage = sanitizeFailure({
      ...failure,
      source: 'SERVER',
      method: 'PUT',
      route: '/v1/media/uploads/portfolio-staging/private-owner/private-file.jpg?sig=private',
    })!;
    const browser = sanitizeFailure({
      ...failure,
      source: 'FRONTEND',
      route: '/v1/media/uploads/portfolio',
      onboardingStep: 'PORTFOLIO',
    })!;
    expect(storage).toMatchObject({
      operation: 'portfolio_upload',
      application: 'PROVIDER',
      route: '/v1/media/uploads/portfolio',
      fingerprint: browser.fingerprint,
    });
    expect(JSON.stringify(storage)).not.toContain('private');
    const attach = { ...failure, source: 'SERVER' as const, route: '/v1/me/provider/portfolio' };
    expect(sanitizeFailure({ ...attach, method: 'POST' })?.operation).toBe('portfolio_save');
    expect(sanitizeFailure({ ...attach, method: 'GET' })?.operation).toBeNull();
  });

  it('does not describe read failures as request publication or draft saving', () => {
    for (const route of ['/v1/me/requests', '/v1/me/request-intakes/private-id']) {
      expect(
        sanitizeFailure({ source: 'SERVER', code: 'INTERNAL_ERROR', method: 'GET', route })
          ?.operation,
      ).toBeNull();
    }
  });
  it('keeps the shared presign title accurate across request and portfolio uploads', () => {
    const shared = {
      source: 'SERVER' as const,
      code: 'DEPENDENCY_UNAVAILABLE',
      route: '/v1/media/presigned-url',
      method: 'POST',
    };
    const request = sanitizeFailure({ ...shared, mediaPurpose: 'request' })!;
    const portfolio = sanitizeFailure({ ...shared, mediaPurpose: 'portfolio' })!;
    const avatar = sanitizeFailure({ ...shared, mediaPurpose: 'avatar' })!;
    expect(request).toMatchObject({ application: 'SEEKER', operation: 'request_media_upload' });
    expect(portfolio).toMatchObject({ application: 'PROVIDER', operation: 'portfolio_upload' });
    expect(avatar).toMatchObject({ application: 'UNKNOWN', operation: 'avatar_upload' });
    expect(new Set([request.title, portfolio.title, avatar.title])).toEqual(
      new Set(['تعذر تجهيز رفع الصور والوسائط · DEPENDENCY_UNAVAILABLE']),
    );
  });
  it('groups the browser and server reports by route/code and suppresses duplicate requests per actor', () => {
    const input = {
      code: 'DEPENDENCY_UNAVAILABLE',
      route: '/v1/media/presigned-url',
      requestId: 'req-1',
      actorUserId: 'user-1',
    };
    const a = sanitizeFailure({ ...input, source: 'SERVER', application: 'PROVIDER' })!;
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
