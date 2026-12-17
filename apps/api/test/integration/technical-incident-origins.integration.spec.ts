import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@homeservicemarketplace/database';
import {
  TECHNICAL_APPLICATIONS,
  TECHNICAL_INCIDENT_SCOPES,
} from '@homeservicemarketplace/contracts';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { TransactionRunner } from '../../src/infrastructure/prisma/transaction.runner';
import type { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { TechnicalIncidentsService } from '../../src/modules/technical-monitor/technical-incidents.service';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';

const run = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
run('Technical incident origin persistence in real PostgreSQL', () => {
  jest.setTimeout(120_000);
  let isolated: IsolatedDatabase;
  let db: PrismaClient;
  let incidents: TechnicalIncidentsService;

  beforeAll(async () => {
    isolated = await createIsolatedDatabase('technical_origins');
    db = isolated.prisma;
    const database = { client: db } as PrismaService;
    // These HIGH-priority fixtures exercise capture/storage, not notification delivery.
    incidents = new TechnicalIncidentsService(
      database,
      new TransactionRunner(database),
      {} as NotificationsService,
    );
  });
  afterAll(async () => {
    await isolated?.dispose();
  });

  it('shows one scanner outage in the active monitor across replicas without attaching any payment or owner', async () => {
    const database = { client: db } as PrismaService;
    const reporters = Array.from(
      { length: 2 },
      () =>
        new TechnicalIncidentsService(
          database,
          new TransactionRunner(database),
          {} as NotificationsService,
        ),
    );
    // Both replicas observe the same polling window even on a clock boundary.
    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now());
    try {
      for (const reporter of reporters) reporter.captureReceiptScannerFailure('DISABLED');
    } finally {
      now.mockRestore();
    }
    await Promise.all(reporters.map((reporter) => reporter.onModuleDestroy()));
    const inbox = await incidents.list({ scope: 'active', search: 'الفحص الآلي لإيصالات الباقات' });
    expect(inbox.total).toBe(1);
    const detail = await incidents.detail(inbox.items[0].id);
    expect(detail).toMatchObject({
      status: 'OPEN',
      priority: 'HIGH',
      occurrenceCount: 1,
      occurrences: [
        {
          source: 'SERVER',
          application: 'PROVIDER',
          diagnosticCode: 'RECEIPT_SCANNER_DISABLED',
          requestId: null,
          statusCode: null,
        },
      ],
    });
    const stored = await db.technicalIncidentOccurrence.findUniqueOrThrow({
      where: { id: detail.occurrences[0].id },
    });
    expect(stored.actorUserId).toBeNull();
    expect(stored.diagnostics).toBeNull();
  });

  it('stores the bounded initiating application per occurrence while grouping a shared outage', async () => {
    const reports = [];
    for (const application of TECHNICAL_APPLICATIONS) {
      const report = await incidents.record({
        source: 'FRONTEND',
        application,
        code: 'NETWORK_ERROR',
        route: '/v1/media/presigned-url',
        requestId: randomUUID(),
      });
      reports.push({ ...report, application });
    }
    expect(new Set(reports.map((report) => report.incidentId)).size).toBe(1);
    const detail = await incidents.detail(reports[0].incidentId);
    expect(detail.occurrenceCount).toBe(TECHNICAL_APPLICATIONS.length);
    expect(detail.title).toBe('تعذر تجهيز رفع الصور والوسائط · NETWORK_ERROR');
    for (const report of reports) {
      expect(
        detail.occurrences.find((value) => value.id === report.occurrenceId)?.application,
      ).toBe(report.application);
      expect(
        await db.technicalIncidentOccurrence.findUniqueOrThrow({
          where: { id: report.occurrenceId },
        }),
      ).toMatchObject({ application: report.application });
    }
  });

  it('reads legacy nullable origins as UNKNOWN and still accepts reports from old clients', async () => {
    const report = await incidents.record({
      source: 'FRONTEND',
      code: 'CLIENT_RUNTIME_ERROR',
      route: '/settings',
      requestId: randomUUID(),
    });
    const saved = await db.technicalIncidentOccurrence.findUniqueOrThrow({
      where: { id: report.occurrenceId },
    });
    expect(saved.application).toBe('UNKNOWN');
    // Simulate an occurrence created before the additive migration.
    await db.technicalIncidentOccurrence.update({
      where: { id: saved.id },
      data: { application: null },
    });
    const detail = await incidents.detail(report.incidentId);
    expect(detail.occurrences[0].application).toBe('UNKNOWN');
  });

  it('enriches one browser/server occurrence without duplicate counts or losing known origin and diagnostics', async () => {
    const common = {
      code: 'DEPENDENCY_UNAVAILABLE',
      route: '/v1/media/presigned-url',
      requestId: randomUUID(),
    };
    const first = await incidents.record({
      ...common,
      source: 'FRONTEND',
      operation: 'api_request',
      diagnostics: { method: 'DELETE', page: '/home', online: true },
    });
    const server = await incidents.record({
      ...common,
      source: 'SERVER',
      application: 'SEEKER',
      method: 'POST',
      diagnostics: { durationMs: 425 },
      mediaPurpose: 'request',
      statusCode: 503,
      diagnosticCode: 'MEDIA_STORAGE_UNAVAILABLE',
    });
    await incidents.record({
      ...common,
      source: 'FRONTEND',
      application: 'ADMIN',
      diagnostics: { method: 'PUT', page: '/admin', durationMs: 3 },
      operation: 'portfolio_upload',
      diagnosticCode: 'MEDIA_STORAGE_MISCONFIGURED',
    });
    await incidents.record({ ...common, source: 'SERVER', operation: 'api_request' });
    expect(server).toEqual(first);
    const detail = await incidents.detail(first.incidentId);
    expect(detail.occurrenceCount).toBe(1);
    expect(detail.occurrences).toHaveLength(1);
    expect(detail.occurrences[0]).toMatchObject({
      source: 'SERVER',
      application: 'SEEKER',
      operation: 'request_media_upload',
      diagnostics: { method: 'POST', durationMs: 425, page: '/home', online: true },
      statusCode: 503,
      diagnosticCode: 'MEDIA_STORAGE_UNAVAILABLE',
    });
  });

  it('persists precise intake context without identifiers, request bodies or raw diagnostics', async () => {
    const report = await incidents.record({
      source: 'SERVER',
      application: 'person@example.test',
      code: 'INTERNAL_ERROR',
      route: '/v1/me/request-intakes/private-person-id/assist?token=private-token',
      method: 'POST',
      statusCode: 500,
      requestId: randomUUID(),
      diagnosticCode: 'private-storage-path',
    });
    const detail = await incidents.detail(report.incidentId);
    expect(detail).toMatchObject({
      title: 'تعذر تشغيل المساعد الذكي للطلب · INTERNAL_ERROR',
      route: '/v1/me/request-intakes/:id/assist',
      occurrences: [
        expect.objectContaining({
          application: 'SEEKER',
          operation: 'request_intake_assist',
          diagnosticCode: null,
        }),
      ],
    });
    const persisted = await db.technicalIncident.findUniqueOrThrow({
      where: { id: report.incidentId },
      include: { occurrences: true },
    });
    expect(JSON.stringify(persisted)).not.toContain('private');
    expect(JSON.stringify(persisted)).not.toContain('person@example.test');
  });

  it('enforces the application allowlist at the database boundary too', async () => {
    const report = await incidents.record({
      source: 'FRONTEND',
      code: 'CLIENT_UNHANDLED_REJECTION',
      route: '/profile',
      application: 'SEEKER',
      requestId: randomUUID(),
    });
    await expect(
      db.technicalIncidentOccurrence.update({
        where: { id: report.occurrenceId },
        data: { application: 'unexpected-origin' },
      }),
    ).rejects.toThrow();
    expect((await incidents.detail(report.incidentId)).occurrences[0].application).toBe('SEEKER');
  });

  it('redacts private values before persistence and again when projecting a malformed stored snapshot', async () => {
    const report = await incidents.record({
      source: 'FRONTEND',
      code: 'NETWORK_ERROR',
      route: '/v1/me/settings',
      diagnostics: {
        page: '/admin/users/private-id?token=private',
        headers: 'private',
        stack: 'private',
        script: 'private.js',
        line: -1,
        online: false,
        method: 'GET',
        errorType: 'private',
      },
    });
    const where = { id: report.occurrenceId };
    const stored = await db.technicalIncidentOccurrence.findUniqueOrThrow({ where });
    expect(stored.application).toBe('ADMIN');
    expect(stored.diagnostics).toEqual({ page: '/admin/users/:id', online: false, method: 'GET' });
    await db.technicalIncidentOccurrence.update({
      where,
      data: {
        diagnostics: { method: 'GET', body: 'private', page: '//private.test', column: 0 },
        diagnosticCode: 'private',
      },
    });
    const projected = await incidents.detail(report.incidentId);
    expect(projected.occurrences[0].diagnostics).toEqual({ method: 'GET' });
    expect(JSON.stringify(projected)).not.toContain('private');
  });

  it('infers older unambiguous records from the endpoint without inventing diagnostic fields', async () => {
    const report = await incidents.record({
      source: 'SERVER',
      code: 'INTERNAL_ERROR',
      route: '/v1/admin/users',
    });
    await db.technicalIncidentOccurrence.update({
      where: { id: report.occurrenceId },
      data: { application: null },
    });
    const detail = await incidents.detail(report.incidentId);
    expect(detail.application).toBe('ADMIN');
    expect(detail.occurrences[0].application).toBe('ADMIN');
    expect(detail.occurrences[0].diagnostics).toBeUndefined();
  });

  it('keeps scopes identical to counts and intersects rather than overrides other filters', async () => {
    const records = await Promise.all(
      ['/v1/admin/dashboard', '/v1/admin/stats', '/v1/admin/notifications'].map((route) =>
        incidents.record({ source: 'SERVER', route, code: 'DEPENDENCY_UNAVAILABLE' }),
      ),
    );
    const [active, resolved, assigned] = records;
    const responder = await db.user.create({
      data: {
        firstName: 'Test',
        lastName: 'Staff',
        email: 'responder@example.test',
      },
    });
    await db.technicalIncident.update({
      where: { id: active.incidentId },
      data: { status: 'IN_PROGRESS', priority: 'CRITICAL' },
    });
    await db.technicalIncident.update({
      where: { id: resolved.incidentId },
      data: { status: 'RESOLVED', priority: 'CRITICAL' },
    });
    await db.technicalIncident.update({
      where: { id: assigned.incidentId },
      data: { status: 'ACKNOWLEDGED', assigneeId: responder.id },
    });
    const stats = await incidents.stats();
    for (const scope of TECHNICAL_INCIDENT_SCOPES) {
      const list = await incidents.list({ scope });
      expect(list.total).toBe(stats[scope]);
      const ids = list.items.map((item) => item.id);
      expect(ids.includes(active.incidentId)).toBe(scope !== 'resolved');
      expect(ids.includes(resolved.incidentId)).toBe(scope === 'resolved');
      expect(ids.includes(assigned.incidentId)).toBe(scope === 'active');
    }
    expect((await incidents.list({ scope: 'critical', status: 'RESOLVED' })).total).toBe(0);
    expect((await incidents.list({ scope: 'unassigned', assigneeId: responder.id })).total).toBe(0);
    expect(
      (await incidents.list({ scope: 'active', search: 'dashboard', pageSize: 1 })).items[0].id,
    ).toBe(active.incidentId);
  });
});
