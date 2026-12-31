import { randomUUID } from 'node:crypto';
import {
  type ExecutionContext,
  type INestApplication,
  UnauthorizedException,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppConfigService } from '../../src/config/app-config.service';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { JwtAuthGuard } from '../../src/modules/iam/authentication/guards/jwt-auth.guard';
import { PermissionResolverService } from '../../src/modules/iam/authorization/services/permission-resolver.service';
import { SearchConsoleService } from '../../src/modules/tracking/admin/search-console.service';
import { TrackingAdminController } from '../../src/modules/tracking/admin/tracking-admin.controller';
import {
  TrackingAdminService,
  TRACKING_READ_ACCESS,
  TRACKING_WRITE_ACCESS,
} from '../../src/modules/tracking/admin/tracking-admin.service';
import { TrackingExplorerRepository } from '../../src/modules/tracking/admin/tracking-explorer.repository';
import { TrackingReportsRepository } from '../../src/modules/tracking/admin/tracking-reports.repository';

const base = '/v1/admin/tracking';
const id = randomUUID();
const actorId = 'it-tracking-admin';
const audit = jest.fn();
const readRows = jest.fn();
const membership = jest.fn();
const grants = jest.fn();
let role: string | null;
let transport: 'header' | 'cookie';

async function boot() {
  const builder = Test.createTestingModule({
    controllers: [TrackingAdminController],
    providers: [
      SearchConsoleService,
      TrackingAdminService,
      TrackingExplorerRepository,
      TrackingReportsRepository,
      { provide: AppConfigService, useValue: { get: () => undefined } },
      {
        provide: PrismaService,
        useValue: {
          client: {
            userRole: { findFirst: membership },
            trackingAdminAudit: { create: audit },
            $queryRaw: readRows,
          },
        },
      },
      { provide: PermissionResolverService, useValue: { resolveFreshForUser: grants } },
    ],
  });
  const moduleRef = await builder
    .overrideGuard(JwtAuthGuard)
    .useValue({
      canActivate(ctx: ExecutionContext) {
        if (!role) throw new UnauthorizedException();
        const req = ctx.switchToHttp().getRequest<{ user: unknown; authTransport: string }>();
        req.user = { id: actorId, roles: [role] };
        req.authTransport = transport;
        return true;
      },
    })
    .compile();
  const app = moduleRef.createNestApplication({ logger: false });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  await app.init();
  return app;
}

describe('Tracking administrator HTTP access and privacy boundary', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await boot();
  });
  afterAll(async () => app.close());
  beforeEach(() => {
    role = 'admin';
    transport = 'header';
    membership.mockResolvedValue({ roleId: 'admin' });
    grants.mockResolvedValue(new Set(TRACKING_WRITE_ACCESS));
    readRows.mockResolvedValue([]);
    audit.mockResolvedValue({ id });
  });

  it.each([
    'search-console',
    'organic-posts',
    'overview',
    'funnels',
    'leads',
    'leads/' + id,
    'events',
    'events/export',
    'links',
    'config',
  ])('requires authentication, current admin membership and read grants on %s', async (path) => {
    const get = () => request(app.getHttpServer()).get(base + '/' + path);
    role = null;
    await get().expect(401);
    role = 'provider';
    await get().expect(403);
    role = 'admin';
    membership.mockResolvedValueOnce(null);
    await get().expect(403);
    grants.mockResolvedValueOnce(new Set(['user:read:any']));
    await get().expect(403);
    expect(readRows).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it('rejects external destinations and invalid campaign dates before saving', async () => {
    const post = {
      week: 1,
      channel: 'threads',
      body: 'Public text',
      plannedDay: '2027-01-01',
      stage: 'draft',
      revision: 0,
      destination: '/guides',
    };
    for (const invalid of [
      { destination: '//evil.test' },
      { plannedDay: '2027-02-31' },
      { channel: 'private' },
      { stage: 'post-now' },
      { week: 14 },
    ]) {
      await request(app.getHttpServer())
        .put(base + '/organic-posts')
        .send({ ...post, ...invalid })
        .expect(400);
    }
    expect(audit).not.toHaveBeenCalled();
  });

  it('audits Search Console reads, including disconnected responses, without recording filters', async () => {
    grants.mockResolvedValue(new Set(TRACKING_READ_ACCESS));
    const report = () =>
      request(app.getHttpServer())
        .get(base + '/search-console?siteUrl=https://other.example')
        .set('x-request-id', 'google-report');
    await report()
      .expect('cache-control', 'private, no-store')
      .expect(200, { status: 'not_configured' });
    expect(audit).toHaveBeenCalledWith({
      data: { actorId, action: 'search-console', requestId: 'google-report' },
      select: { id: true },
    });
    audit.mockRejectedValueOnce(new Error('offline'));
    await report().expect(500);
  });

  it('rejects all writes without write permission and enforces cookie CSRF', async () => {
    grants.mockResolvedValue(new Set(TRACKING_READ_ACCESS));
    const api = request(app.getHttpServer());
    await api
      .put(base + '/organic-posts')
      .send({})
      .expect(403);
    await api
      .post(base + '/links')
      .send({})
      .expect(403);
    await api
      .patch(base + '/links/' + id)
      .send({})
      .expect(403);
    await api
      .patch(base + '/leads/' + id)
      .send({})
      .expect(403);
    await api
      .put(base + '/config')
      .send({})
      .expect(403);
    grants.mockResolvedValue(new Set(TRACKING_WRITE_ACCESS));
    transport = 'cookie';
    await api
      .put(base + '/organic-posts')
      .send({})
      .expect(403);
    await api
      .patch(base + '/leads/' + id)
      .send({ status: 'needs_help' })
      .expect(403);
  });

  it('rejects arbitrary destinations, impossible thresholds, invalid filters and fabricated completions', async () => {
    const api = request(app.getHttpServer());
    for (const destinationUrl of [
      '//bad.example',
      '/signup?token=bogus',
      '/r/loop',
      'https://bad.example',
    ]) {
      await api
        .post(base + '/links')
        .send({ name: 'Test', slug: 'test', campaign: 'new', channel: 'web', destinationUrl })
        .expect(400);
    }
    await api
      .put(base + '/config')
      .send({
        fullSiteMinPages: 2,
        fullSiteMinScrollPages: 3,
        fullSiteMinScrollPercent: 75,
        fullSiteMinSeconds: 60,
        requiredPageGroups: [],
        providerHesitationSeconds: 30,
        abandonedThresholdMinutes: 5,
      })
      .expect(400);
    await api
      .patch(base + '/leads/' + id)
      .send({ status: 'completed' })
      .expect(400);
    await api.get(base + '/events?cursor=bad').expect(400);
    await api.get(base + '/leads?limit=101').expect(400);
    await api.get(base + '/overview?from=2024-01-01&to=2025-01-01').expect(400);
    await api.get(base + '/overview?from=1970-01-01&to=9999-12-31').expect(400);
    expect(audit).not.toHaveBeenCalled();
  });

  it('fails closed before any CSV data is read if audit storage is unavailable', async () => {
    audit.mockRejectedValueOnce(new Error('offline'));
    await request(app.getHttpServer())
      .get(base + '/events/export')
      .expect(500);
    expect(readRows).not.toHaveBeenCalled();
  });

  it('audits a streamed export, masks identifiers and neutralises spreadsheet formulas', async () => {
    readRows.mockResolvedValueOnce([
      {
        id,
        occurredAt: new Date(),
        sessionId: id,
        userId: 'private-id',
        role: 'visitor',
        eventName: 'page_view',
        eventCategory: 'visit',
        platform: 'web',
        campaign: ' =1+1',
        properties: { otp: '123456', email: 'private@example.test' },
      },
    ]);
    const response = await request(app.getHttpServer())
      .get(base + '/events/export?search=private')
      .set('x-request-id', 'tracking-report')
      .expect(200);
    expect(response.headers['content-type']).toContain('text/csv');
    expect(response.text).toContain("' =1+1");
    expect(response.text).not.toContain(id);
    expect(response.text).not.toMatch(/private|123456/);
    expect(audit).toHaveBeenCalledWith({
      data: { actorId, action: 'events.export', requestId: 'tracking-report' },
      select: { id: true },
    });
  });
});
