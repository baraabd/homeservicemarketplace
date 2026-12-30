import { randomUUID } from 'node:crypto';
import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PrismaClient } from '@homeservicemarketplace/database';
import { AppConfigService } from '../../src/config/app-config.service';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { buildRequestBodyParser } from '../../src/infrastructure/http/request-body';
import { JwtAuthGuard } from '../../src/modules/iam/authentication/guards/jwt-auth.guard';
import {
  TrackingController,
  SmartLinkController,
} from '../../src/modules/tracking/tracking.controller';
import { verifiedRegistration } from '../../src/modules/tracking/tracking.identity';
import { signature } from '../../src/modules/tracking/tracking.privacy';
import { TrackingWorker } from '../../src/modules/tracking/tracking.worker';

const gated = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
const key = randomUUID();
const config: Record<string, string | number> = {
  TRACKING_CONTACT_PEPPER: randomUUID(),
  TRACKING_RECOVERY_KEY: randomUUID(),
  TRACKING_RETENTION_DAYS: 90,
  TRACKING_MMP_SECRET: key,
  TRACKING_WEBHOOK_SECRET: randomUUID(),
  TRACKING_CONVERSION_URL: 'https://example.invalid/convert',
  TRACKING_RECOVERY_URL: 'https://example.invalid/remind',
};
const base = '/v1/tracking/';
const slug = 'test-' + randomUUID();
const userId = 'tracking-' + randomUUID();
const sessionIds: string[] = [];
const install = randomUUID();
function journey() {
  const id = randomUUID();
  sessionIds.push(id);
  return {
    session_id: id,
    session_token: randomUUID(),
    anonymous_id: randomUUID(),
    platform: 'web',
    role: 'provider',
    consent_granted: true,
    marketing_consent: false,
    recovery_consent: true,
    context: {
      path: '/',
      utm_first: { source: 'social', gclid: 'no' },
      utm_last: { campaign: 'autumn' },
      link_slug: slug,
    },
  };
}
function event(event_name: string, event_category: string, properties: object) {
  return {
    event_name,
    event_category,
    event_id: randomUUID(),
    idempotency_key: randomUUID(),
    schema_version: '1.0.0',
    occurred_at: new Date().toISOString(),
    properties,
  };
}

gated('Tracking HTTP and PostgreSQL', () => {
  let app: INestApplication;
  let linkId: string;
  const db = new PrismaClient();
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [TrackingController, SmartLinkController],
      providers: [
        TrackingWorker,
        { provide: PrismaService, useValue: { client: db } },
        {
          provide: AppConfigService,
          useValue: { isTest: true, get: (name: string) => config[name] },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => false })
      .compile();
    app = moduleRef.createNestApplication({ bodyParser: false });
    app.use(buildRequestBodyParser());
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    await app.init();
    const link = await db.trackingLink.create({
      data: {
        slug,
        channel: 'social',
        campaign: 'campaign',
        name: 'test',
        destinationUrl: '/signup',
      },
    });
    linkId = link.id;
  });
  afterAll(async () => {
    await db.trackingSession.deleteMany({
      where: { OR: [{ id: { in: sessionIds } }, { installId: install }] },
    });
    await db.trackingAdminAudit.deleteMany({ where: { targetId: { in: sessionIds } } });
    await db.trackingLink.deleteMany({ where: { slug } });
    await db.$disconnect();
    await app.close();
  });
  const post = (path: string, data: object) =>
    request(app.getHttpServer())
      .post(base + path)
      .send(data);
  it('resolves an active link without tracking the redirect before consent', async () => {
    const r = await request(app.getHttpServer())
      .get('/r/' + slug + '?next=https://example.invalid')
      .expect(302);
    expect(r.headers.location).toBe(
      'https://bamrak.com/signup?bm_link=' + slug + '&utm_source=social&utm_campaign=campaign',
    );
    expect(r.headers['set-cookie']).toBeUndefined();
    await post('events/batch', { ...journey(), consent_granted: false, events: [] }).expect(400);
  });
  it('serializes competing retries, thresholds and deduplication per view', async () => {
    const s = journey();
    const paths = ['/', '/explore', '/faq', '/pricing', '/signup'];
    const events = paths.flatMap((path, i) => {
      const view = { path, page_view_id: randomUUID() };
      return [
        event('page_view', 'visit', {
          ...view,
          page_group: ['home', 'services', 'faq', 'pricing', 'auth'][i],
        }),
        event('scroll_depth', 'engagement', { ...view, depth: 75 }),
        event('scroll_depth', 'engagement', { ...view, depth: 75 }),
        event('engagement_heartbeat', 'engagement', { ...view, active_duration_ms: 24000 }),
      ];
    });
    events.push(event('link_opened', 'link', { link_slug: slug }));
    const payload = { ...s, events };
    const responses = await Promise.all([
      post('events/batch', payload).expect(200),
      post('events/batch', payload).expect(200),
    ]);
    expect(responses.map((r) => r.body.accepted).sort((a, b) => a - b)).toEqual([0, 16]);
    const where = { sessionId: s.session_id };
    expect(
      await db.trackingEvent.count({ where: { ...where, eventName: 'full_site_browsed' } }),
    ).toBe(1);
    const visit = await db.trackingSession.findUniqueOrThrow({ where: { id: s.session_id } });
    expect(visit).toMatchObject({
      activeDurationSeconds: 120,
      isFullSiteBrowsed: true,
      pagesViewedCount: 5,
      firstTouchUtm: { source: 'social' },
    });
    expect(visit.firstTouchUtm).not.toHaveProperty('gclid');
    expect(visit.sessionToken).not.toEqual(s.session_token);
    await post('events/batch', { ...payload, session_token: randomUUID() }).expect(403);
    await post('withdraw', { session_id: s.session_id, session_token: s.session_token }).expect(
      204,
    );
    await post('events/batch', payload).expect(403);
    expect(await db.trackingEvent.count({ where })).toBe(0);
  });
  it('keeps assistance after contact, verifies identity and records a single server-side completion', async () => {
    const s = { ...journey(), marketing_consent: true };
    const where = { sessionId: s.session_id };
    const feedback = { ...s, step_name: 'signup_started', idempotency_key: randomUUID() };
    await post('leads/feedback', feedback).expect(200);
    expect(await db.registrationLead.count({ where })).toBe(0);
    const contact = {
      ...s,
      step_name: 'contact_entered',
      contact: 'example@example.org',
      idempotency_key: randomUUID(),
    };
    await post('leads/progress', contact).expect(200);
    await post('leads/progress', contact).expect(200);
    await post('leads/progress', {
      ...s,
      step_name: 'otp_sent',
      idempotency_key: randomUUID(),
    }).expect(200);
    await post('leads/feedback', {
      ...feedback,
      idempotency_key: randomUUID(),
      reason: 'otp_problem',
    }).expect(200);
    const lead = await db.registrationLead.findFirstOrThrow({ where });
    expect(lead).toMatchObject({
      helpRequested: true,
      status: 'needs_help',
      frictionReason: 'otp_problem',
      currentStep: 'signup_started',
      lastCompletedStep: 'otp_sent',
    });
    expect(JSON.stringify(lead)).not.toContain(contact.contact);
    expect(lead.recoveryEnvelope).toBeTruthy();
    await post('leads/progress', {
      ...s,
      step_name: 'signup_completed',
      idempotency_key: randomUUID(),
    }).expect(400);
    const header = s.session_id + '.' + s.session_token;
    await db.$transaction((tx) => verifiedRegistration(tx, header, userId, 'customer'));
    expect(
      await db.trackingEvent.count({ where: { ...where, eventName: 'sign_up_completed' } }),
    ).toBe(0);
    for (const uid of [userId, userId, userId + '2'])
      await db.$transaction((tx) => verifiedRegistration(tx, header, uid, 'provider'));
    expect(
      await db.trackingEvent.count({ where: { ...where, eventName: 'sign_up_completed', userId } }),
    ).toBe(1);
    expect(
      await db.trackingAdminAudit.count({
        where: { targetId: s.session_id, action: 'identity.conflict' },
      }),
    ).toBe(1);
    expect(await db.trackingOutbox.count({ where: { ...where, kind: 'conversion' } })).toBe(1);
    expect(await db.registrationLead.findFirst({ where })).toMatchObject({
      status: 'completed',
      userId,
      recoveryEnvelope: null,
    });
  });
  it('refuses unsigned MMP input and applies signed out-of-order callbacks once per install', async () => {
    const data = {
      install_id: install,
      app_role: 'provider_app',
      platform: 'android',
      consent_granted: true,
      marketing_consent: false,
      schema_version: '1.0.0',
      occurred_at: new Date().toISOString(),
    };
    await post('webhooks/mmp', data).expect(401);
    await request(app.getHttpServer()).post('/api/v1/tracking/webhooks/mmp').send(data).expect(401);
    for (const name of [
      'app_first_open',
      'app_installed',
      'app_installed',
      'deferred_deep_link_matched',
    ]) {
      const payload = JSON.stringify({
        ...data,
        event_id: randomUUID(),
        idempotency_key: randomUUID(),
        event_name: name,
        ...(name === 'deferred_deep_link_matched' ? { attributed_link_id: linkId } : {}),
      });
      const stamp = String(Math.floor(Date.now() / 1000));
      await request(app.getHttpServer())
        .post(base + 'webhooks/mmp')
        .set('Content-Type', 'application/json')
        .set('X-Tracking-Timestamp', stamp)
        .set('X-Tracking-Signature', signature(key, stamp, payload))
        .send(payload)
        .expect(200);
    }
    expect(await db.trackingEvent.count({ where: { installId: install } })).toBe(3);
    expect(
      await db.appInstallAttribution.findUnique({ where: { installId: install } }),
    ).toMatchObject({ linkId, platform: 'android', appType: 'provider' });
    expect((await db.trackingLink.findUniqueOrThrow({ where: { slug } })).appInstallsCount).toBe(1);
  });
  it('claims a stale lead once, retries a signed reminder and stops it on withdrawal', async () => {
    const s = journey();
    const where = { sessionId: s.session_id };
    await post('leads/progress', {
      ...s,
      step_name: 'contact_entered',
      contact: 'example@example.org',
      idempotency_key: randomUUID(),
    }).expect(200);
    const lead = await db.registrationLead.findFirstOrThrow({ where });
    const candidate = { id: lead.id, updatedAt: lead.updatedAt };
    const worker = app.get(TrackingWorker);
    await worker.expire(candidate, new Date(lead.lastActivityAt.valueOf() - 1));
    expect(await db.trackingOutbox.count({ where })).toBe(0);
    const cutoff = new Date(lead.lastActivityAt.valueOf() + 1);
    await Promise.all([worker.expire(candidate, cutoff), worker.expire(candidate, cutoff)]);
    expect(await db.trackingOutbox.count({ where })).toBe(1);
    const job = await db.trackingOutbox.findFirstOrThrow({ where });
    const send = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 503 }));
    try {
      await Promise.all([worker.runJob(job), worker.runJob(job)]);
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0][1]?.headers).toMatchObject({
        'Idempotency-Key': job.idempotencyKey,
      });
      const failed = await db.trackingOutbox.findUniqueOrThrow({ where: { id: job.id } });
      expect(failed.attempts).toBe(1);
      expect(failed.nextAttemptAt.valueOf()).toBeGreaterThan(Date.now());
      await post('withdraw', { session_id: s.session_id, session_token: s.session_token }).expect(
        204,
      );
      await worker.runJob(failed);
      expect(send).toHaveBeenCalledTimes(1);
      expect(await db.trackingOutbox.count({ where })).toBe(0);
    } finally {
      send.mockRestore();
    }
  });
});
