import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@homeservicemarketplace/database';
import { AppConfigService } from '../../src/config/app-config.service';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import * as authorization from '../../src/modules/iam/authorization/current-admin';
import { TrackingAdminService } from '../../src/modules/tracking/admin/tracking-admin.service';
import { adminQuery } from '../../src/modules/tracking/admin/tracking-admin.validation';
import { TrackingExplorerRepository } from '../../src/modules/tracking/admin/tracking-explorer.repository';
import { TrackingReportsRepository } from '../../src/modules/tracking/admin/tracking-reports.repository';
import { fixturePrefix } from '../support/db-isolation';

const dbDescribe = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
const prefix = fixturePrefix('tracking-admin');
const actor = { actorId: prefix + 'actor' };
const slug = prefix + 'campaign';

dbDescribe('Tracking reports and transactional administration (Postgres)', () => {
  it('isolates attribution, resolves tied cursors, counts unique actors and audits recovery exactly once', async () => {
    const db = new PrismaClient();
    const moduleRef = await Test.createTestingModule({
      providers: [
        TrackingAdminService,
        TrackingExplorerRepository,
        TrackingReportsRepository,
        { provide: PrismaService, useValue: { client: db } },
        { provide: AppConfigService, useValue: { get: () => 'configured' } },
      ],
    }).compile();
    const admin = moduleRef.get(TrackingAdminService);
    const explorer = moduleRef.get(TrackingExplorerRepository);
    const reports = moduleRef.get(TrackingReportsRepository);
    const cleanup = async () => {
      await db.trackingAdminAudit.deleteMany({ where: { actorId: actor.actorId } });
      await db.trackingSession.deleteMany({ where: { id: { startsWith: prefix } } });
      await db.trackingLink.deleteMany({ where: { slug } });
      await db.organicPost.deleteMany({ where: { body: { startsWith: prefix } } });
    };
    // These fixtures exercise real database commands without granting any
    // account a system role. HTTP tests separately cover live revocation.
    const membership = jest
      .spyOn(authorization, 'hasCurrentAdminMembership')
      .mockResolvedValue(true);
    try {
      await cleanup();
      const draft = {
        week: 13,
        channel: 'threads',
        revision: 0,
        plannedDay: '2027-01-21',
        body: prefix + 'copy',
        destination: '/apps/customer',
        stage: 'draft',
      } as const;
      const saved = await admin.saveOrganicPost(actor, draft);
      await expect(admin.saveOrganicPost(actor, draft)).rejects.toMatchObject({ status: 409 });
      const ready = { ...draft, revision: 1, stage: 'ready' as const };
      await admin.saveOrganicPost(actor, ready);
      await expect(admin.saveOrganicPost(actor, ready)).rejects.toMatchObject({ status: 409 });
      expect((await admin.organicCalendar(actor)).items).toContainEqual({ ...ready, revision: 2 });
      expect(
        await db.trackingAdminAudit.count({
          where: { actorId: actor.actorId, targetId: saved.id },
        }),
      ).toBe(2);
      const linkInput = {
        slug,
        channel: 'social',
        name: 'Test',
        campaign: 'Launch',
        destinationUrl: '/signup',
      };
      const { id: linkId } = await admin.createLink(actor, linkInput);
      await expect(admin.createLink(actor, linkInput)).rejects.toMatchObject({ status: 409 });
      const stamp = new Date('2026-03-03T00:00:00Z');
      const sessionId = prefix + 'one';
      const session = {
        platform: 'web',
        role: 'provider',
        landingPage: '/signup',
        consentGranted: true,
        recoveryConsent: true,
        anonymousId: randomUUID(),
        attributedLinkId: linkId,
        firstTouchUtm: { source: 'social' },
        lastTouchUtm: { source: 'social', campaign: 'Launch' },
        startedAt: stamp,
        pagesViewedCount: 3,
      };
      await db.trackingSession.createMany({
        data: [
          { ...session, id: sessionId, sessionToken: randomUUID(), isFullSiteBrowsed: true },
          { ...session, id: prefix + 'two', sessionToken: randomUUID() },
          {
            ...session,
            id: prefix + 'old',
            sessionToken: randomUUID(),
            startedAt: new Date('2026-03-02T12:00:00Z'),
          },
          { ...session, id: prefix + 'revoked', sessionToken: randomUUID(), consentGranted: false },
          { ...session, id: prefix + 'postback', sessionToken: randomUUID(), pagesViewedCount: 0 },
        ],
      });
      const lead = await db.registrationLead.create({
        data: {
          sessionId,
          role: 'provider',
          contactMasked: 'a***@***',
          contactHash: randomUUID(),
          status: 'needs_help',
          currentStep: 'otp_sent',
          lastActivityAt: stamp,
          recoveryConsent: true,
          recoveryEnvelope: 'ciphertext',
          hasTechnicalError: true,
          frictionReason: 'otp_problem',
        },
      });
      await db.registrationLead.create({
        data: {
          sessionId: prefix + 'two',
          role: 'provider',
          contactMasked: 'b***@***',
          contactHash: randomUUID(),
          status: 'abandoned',
          lastActivityAt: stamp,
        },
      });
      const events = [
        ['signup_started', 'registration', 0],
        ['signup_started', 'registration', 1],
        ['contact_entered', 'registration', 9],
        ['link_opened', 'link', 0],
        ['app_installed', 'app_install', 0],
        ['registration_error', 'error', 15],
        ['service_area_set', 'registration', 16],
        ['documents_uploaded', 'registration', 18],
        ['category_selected', 'registration', 20],
      ] as const;
      await db.trackingEvent.createMany({
        data: events.map(([eventName, eventCategory, seconds]) => ({
          eventName,
          eventCategory,
          idempotencyKey: randomUUID(),
          role: 'provider',
          platform: 'web',
          sessionId,
          anonymousId: session.anonymousId,
          linkId,
          occurredAt: new Date(stamp.getTime() + seconds * 1000),
          context: {
            utm_first: { source: 'social', gclid: 'leak' },
            device_type: 'mobile',
            session_token: 'leak',
          },
          properties: {
            error_code: 'otp_delivery_failed',
            otp: 'leak',
            nested: { secret: 'leak' },
          },
        })),
      });
      await db.trackingEvent.createMany({
        data: [
          [sessionId, 'preferences_set', 1],
          [sessionId, 'otp_verified', 10],
          [prefix + 'two', 'otp_verified', 10],
          [prefix + 'two', 'sign_up_completed', 12],
        ].map(([sessionId, eventName, seconds]) => ({
          sessionId: String(sessionId),
          eventName: String(eventName),
          eventCategory: 'registration',
          role: 'customer',
          platform: 'backend',
          linkId,
          anonymousId: session.anonymousId,
          idempotencyKey: randomUUID(),
          occurredAt: new Date(stamp.getTime() + Number(seconds) * 1000),
        })),
      });
      const q = adminQuery({
        from: '2026-03-03',
        to: '2026-03-03',
        role: 'provider',
        source: 'social',
        linkId,
        limit: 1,
      });
      const overview = await reports.overview(q, true);
      expect(overview.uniqueVisitors).toBe(1);
      expect(overview.fullSitePercent).toBe(50);
      expect(overview.metrics.visits).toEqual({
        value: 2,
        previous: 1,
        series: [2],
        deltaPercent: 100,
      });
      expect(overview.metrics.stalledProviders.value).toBe(2);
      const leapYear = adminQuery({ from: '2024-01-01', to: '2024-12-31', linkId });
      const year = await reports.overview(leapYear, false);
      expect(year.metrics.visits.series).toHaveLength(366);
      expect(year.metrics.visits.series.every((value) => value === 0)).toBe(true);
      // Even a malformed internal caller cannot allocate beyond the server limit.
      const bounded = await reports.overview({ ...q, days: Number.MAX_SAFE_INTEGER }, false);
      expect(bounded.metrics.visits.series).toHaveLength(366);
      expect(bounded.metrics.visits.series[0]).toBe(2);
      expect(overview.providerInstalls).toBe(1);
      expect(overview.providerAbandoned).toBe(1);
      const funnel = await reports.funnels(q);
      for (const row of funnel.provider.filter((item) =>
        ['category_selected', 'documents_uploaded'].includes(item.step),
      )) {
        expect(row).toMatchObject({
          count: 1,
          conversionPercent: 100,
          medianSeconds: null,
          averageSeconds: null,
        });
      }
      const customers = await reports.funnels({ ...q, role: 'customer' });
      expect(customers.customer.find((item) => item.step === 'otp_verified')).toMatchObject({
        count: 2,
        conversionPercent: 100,
        medianSeconds: 2,
      });
      expect(funnel.provider[0]).toMatchObject({
        count: 1,
        conversionPercent: 100,
        dropOffPercent: 0,
        medianSeconds: 9,
        averageSeconds: 9,
      });
      expect((await reports.links(q)).items[0]).toMatchObject({
        clicks: 1,
        visits: 2,
        fullSiteBrowsers: 1,
        installs: 1,
      });
      const first = await explorer.leads(q);
      expect(first.items[0].id).toBe(lead.id);
      expect((await explorer.leads({ ...q, cursor: first.nextCursor! })).items[0].status).toBe(
        'abandoned',
      );
      const detail = await explorer.detail(lead.id, q);
      expect(detail.canRecover).toBe(true);
      expect(detail.timeline.items[0].properties).toMatchObject({
        utm_first_source: 'social',
        device_type: 'mobile',
      });
      expect(JSON.stringify(detail)).not.toMatch(/ciphertext|contactHash|leak/);
      const seen = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await explorer.events({ ...q, cursor, search: 'launch' });
        for (const row of page.items) {
          expect(seen.has(row.id)).toBe(false);
          seen.add(row.id);
        }
        cursor = page.nextCursor ?? undefined;
      } while (cursor && seen.size <= events.length);
      expect(seen.size).toBe(events.length);
      await admin.updateLead(actor, lead.id, {
        adminNotes: 'Call test@example.test',
        requestRecovery: true,
      });
      await admin.updateLead(actor, lead.id, { requestRecovery: true });
      const current = await explorer.detail(lead.id, q);
      expect(current.adminNotes).not.toContain('@');
      expect(current.canRecover).toBe(false);
      expect(current.lastActivityAt).toBe(stamp.toISOString());
      expect(await db.trackingOutbox.count({ where: { leadId: lead.id } })).toBe(1);
      expect(
        await db.trackingAdminAudit.count({ where: { actorId: actor.actorId, targetId: lead.id } }),
      ).toBe(2);
      await db.registrationLead.update({
        where: { id: lead.id },
        data: { recoveryConsent: false },
      });
      await expect(
        admin.updateLead(actor, lead.id, { requestRecovery: true }),
      ).rejects.toMatchObject({ status: 409 });
      await admin.toggleLink(actor, linkId, false);
      expect((await reports.links(q)).items[0].isActive).toBe(false);
      expect((await admin.settings()).health.pending).toBeGreaterThanOrEqual(1);
    } finally {
      membership.mockRestore();
      await cleanup();
      await moduleRef.close();
      await db.$disconnect();
    }
  }, 30_000);
});
