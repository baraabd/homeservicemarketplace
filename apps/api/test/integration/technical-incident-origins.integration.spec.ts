import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@homeservicemarketplace/database';
import { TECHNICAL_APPLICATIONS } from '@homeservicemarketplace/contracts';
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
    });
    const server = await incidents.record({
      ...common,
      source: 'SERVER',
      application: 'SEEKER',
      method: 'POST',
      mediaPurpose: 'request',
      statusCode: 503,
      diagnosticCode: 'MEDIA_STORAGE_UNAVAILABLE',
    });
    await incidents.record({
      ...common,
      source: 'FRONTEND',
      application: 'ADMIN',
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
});
