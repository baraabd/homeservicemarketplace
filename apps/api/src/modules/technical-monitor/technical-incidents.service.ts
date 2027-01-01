import { entityReference } from '../../shared/identity/entity-reference';
import { normalizeEntityCode } from '@homeservicemarketplace/contracts';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
} from '@nestjs/common';
import type {
  TechnicalIncidentDetail,
  TechnicalIncidentListQuery,
  TechnicalIncidentListResponse,
  TechnicalIncidentScope,
  TechnicalIncidentStats,
  TechnicalIncidentSummary,
  TechnicalIncidentUpdateRequest,
  TechnicalIncidentReportResponse,
  TechnicalTeamMember,
} from '@homeservicemarketplace/contracts';
import type { Prisma, PrismaTx, TechnicalIncident } from '@homeservicemarketplace/database';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import { NotificationWriter } from '../notifications/notification-writer';
import {
  canDeferFromOccurrence,
  normalizeTechnicalApplication,
  RECEIPT_SCANNER_DIAGNOSTICS,
  resolveTechnicalApplication,
  sanitizeDiagnostics,
  sanitizeServerDiagnosticCode,
  sanitizeFailure,
  sanitizeIncidentNote,
  type TechnicalFailureInput,
} from './technical-incident-policy';

const MEMBER_SELECT = { id: true, firstName: true, lastName: true } as const;
const ACTIVE: Prisma.TechnicalIncidentWhereInput = { status: { not: 'RESOLVED' } };
// The inbox and dashboard must use exactly the same predicates, including after assignment or resolution.
const SCOPES: Record<TechnicalIncidentScope, Prisma.TechnicalIncidentWhereInput> = {
  active: ACTIVE,
  critical: { ...ACTIVE, priority: 'CRITICAL' },
  unassigned: { ...ACTIVE, assigneeId: null },
  resolved: { status: 'RESOLVED' },
};
const LATEST_FIRST = [
  { createdAt: 'desc' },
  { id: 'desc' },
] satisfies Prisma.TechnicalIncidentOccurrenceOrderByWithRelationInput[];
type MemberRow = { id: string; firstName: string; lastName: string };
type OriginRow = {
  application: string | null;
  onboardingStep: string | null;
  operation: string | null;
};
type IncidentRow = TechnicalIncident & { assignee?: MemberRow | null; occurrences?: OriginRow[] };

@Injectable()
export class TechnicalIncidentsService implements OnModuleDestroy {
  private readonly logger = new Logger(TechnicalIncidentsService.name);
  private readonly pendingCaptures = new Set<Promise<void>>();
  private readonly lastEventKeys = new Map<string, string>();
  private stopping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly transactions: TransactionRunner,
    private readonly notifications: NotificationWriter,
  ) {}

  /** An outage can be observed on a successful checkout. Do not report the
   * provider's identity, payment, receipt, raw scanner response or an HTTP error. */
  captureReceiptScannerFailure(
    reason: keyof typeof RECEIPT_SCANNER_DIAGNOSTICS = 'UNAVAILABLE',
  ): void {
    this.captureBestEffort({
      source: 'SERVER',
      application: 'PROVIDER',
      route: '/v1/me/annual-plans/payments',
      code: 'DEPENDENCY_UNAVAILABLE',
      diagnosticCode: RECEIPT_SCANNER_DIAGNOSTICS[reason],
    });
  }

  /** Reporting never replaces an original application response or recursively reports itself. */
  captureBestEffort(input: TechnicalFailureInput): void {
    if (this.stopping || this.pendingCaptures.size >= 32) return;
    const safe = sanitizeFailure(input);
    if (!safe) return;
    // Avoid a database write for every readiness poll. Only server-allowlisted
    // scanner codes can occupy a slot. Retry on the next poll if recording fails.
    const { coalesceBy, eventKey } = safe;
    if (coalesceBy) {
      if (this.lastEventKeys.get(coalesceBy) === eventKey) return;
      this.lastEventKeys.set(coalesceBy, eventKey);
    }
    const pending = this.record(input)
      .then(() => undefined)
      .catch(() => {
        if (coalesceBy && this.lastEventKeys.get(coalesceBy) === eventKey)
          this.lastEventKeys.delete(coalesceBy);
        this.logger.warn({ msg: 'technical.incident.capture_unavailable' });
      })
      .finally(() => {
        this.pendingCaptures.delete(pending);
      });
    this.pendingCaptures.add(pending);
  }

  async onModuleDestroy(): Promise<void> {
    // Nest destroys this dependent module before PrismaModule. Stop admission
    // before waiting so a late 5xx cannot reopen Prisma during its disconnect.
    // Each admitted transaction already has a five-second execution timeout.
    this.stopping = true;
    await Promise.allSettled([...this.pendingCaptures]);
  }

  async record(
    input: TechnicalFailureInput,
    outer?: PrismaTx,
  ): Promise<TechnicalIncidentReportResponse> {
    const safe = sanitizeFailure(input);
    if (!safe) throw new BadRequestException({ code: 'VALIDATION_ERROR' });
    const write = async (tx: PrismaTx) => {
      // Serializes just this fingerprint across all API replicas, including its first insert.
      await lockIncidentFingerprint(tx, safe.fingerprint);
      let incident = await tx.technicalIncident.findUnique({
        where: { fingerprint: safe.fingerprint },
      });
      const created = !incident;
      if (!incident)
        incident = await tx.technicalIncident.create({
          data: {
            fingerprint: safe.fingerprint,
            title: safe.title,
            code: safe.code,
            route: safe.route,
            priority: safe.priority,
            occurrenceCount: 0,
          },
        });
      const existing = await tx.technicalIncidentOccurrence.findUnique({
        where: { incidentId_eventKey: { incidentId: incident.id, eventKey: safe.eventKey } },
      });
      if (existing) {
        // A browser can arrive before the async server reporter. Upgrade proof, never downgrade it.
        const previous = sanitizeDiagnostics(existing.diagnostics);
        const diagnostics =
          input.source === 'SERVER'
            ? { ...previous, ...safe.diagnostics }
            : { ...safe.diagnostics, ...previous };
        await tx.technicalIncidentOccurrence.update({
          where: { id: existing.id },
          data: {
            ...(Object.keys(diagnostics).length ? { diagnostics } : {}),
            release: existing.release ?? safe.release,
            ...(input.source === 'SERVER'
              ? {
                  source: 'SERVER',
                  statusCode: safe.statusCode ?? existing.statusCode,
                  diagnosticCode: safe.diagnosticCode ?? existing.diagnosticCode,
                }
              : {}),
            onboardingStep: existing.onboardingStep ?? safe.onboardingStep,
            operation:
              safe.operation &&
              (!existing.operation ||
                existing.operation === 'api_request' ||
                (input.source === 'SERVER' && safe.operation !== 'api_request'))
                ? safe.operation
                : existing.operation,
            // A server report can refine a browser hint for the same request.
            // Missing context must never erase an origin already captured.
            application:
              safe.application !== 'UNKNOWN' &&
              (input.source === 'SERVER' ||
                normalizeTechnicalApplication(existing.application) === 'UNKNOWN')
                ? safe.application
                : normalizeTechnicalApplication(existing.application),
          },
        });
        if (safe.priority === 'CRITICAL' && incident.priority !== 'CRITICAL') {
          const escalated = await tx.technicalIncident.update({
            where: { id: incident.id },
            data: { priority: 'CRITICAL', version: { increment: 1 } },
          });
          await tx.technicalIncidentEvent.create({
            data: {
              incidentId: incident.id,
              action: 'ESCALATED',
              status: escalated.status,
              priority: 'CRITICAL',
              assigneeId: escalated.assigneeId,
            },
          });
          if (escalated.status !== 'RESOLVED') await this.notifyResponders(escalated, tx);
        }
        return { id: incident.id, incidentId: incident.id, occurrenceId: existing.id };
      }
      const reopened = incident.status === 'RESOLVED';
      const escalated = safe.priority === 'CRITICAL' && incident.priority !== 'CRITICAL';
      const row = await tx.technicalIncident.update({
        where: { id: incident.id },
        data: {
          title: safe.title,
          occurrenceCount: { increment: 1 },
          lastSeenAt: new Date(),
          version: { increment: 1 },
          ...(reopened ? { status: 'OPEN', resolvedAt: null } : {}),
          ...(escalated ? { priority: 'CRITICAL' } : {}),
        },
      });
      const occurrence = await tx.technicalIncidentOccurrence.create({
        data: {
          incidentId: row.id,
          eventKey: safe.eventKey,
          source: input.source,
          application: safe.application,
          actorUserId: input.actorUserId ?? null,
          statusCode: safe.statusCode,
          requestId: safe.requestId,
          operation: safe.operation,
          onboardingStep: safe.onboardingStep,
          release: safe.release,
          diagnosticCode: safe.diagnosticCode,
          ...(safe.diagnostics ? { diagnostics: { ...safe.diagnostics } } : {}),
        },
      });
      if (created || reopened || escalated) {
        await tx.technicalIncidentEvent.create({
          data: {
            incidentId: row.id,
            action: created ? 'CREATED' : reopened ? 'REOPENED' : 'ESCALATED',
            status: row.status,
            priority: row.priority,
            assigneeId: row.assigneeId,
          },
        });
        if (row.priority === 'CRITICAL') await this.notifyResponders(row, tx);
      }
      return { id: row.id, incidentId: row.id, occurrenceId: occurrence.id };
    };
    return outer ? write(outer) : this.transactions.run(write, { timeout: 5000 });
  }

  async authorizeProviderDeferral(
    userId: string,
    incidentId: string,
    taskId: string,
  ): Promise<void> {
    if (!['PORTFOLIO', 'WORKING_HOURS', 'PUBLIC_PROFILE'].includes(taskId))
      throw new BadRequestException({ code: 'VALIDATION_ERROR' });
    const incident = await this.prisma.client.technicalIncident.findUnique({
      where: { id: incidentId },
      include: {
        occurrences: {
          where: { actorUserId: userId, createdAt: { gte: new Date(Date.now() - 86_400_000) } },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 100,
        },
      },
    });
    if (
      !incident ||
      !incident.occurrences.some((occurrence) =>
        canDeferFromOccurrence(taskId, occurrence, incident.route, incident.code),
      )
    ) {
      throw new BadRequestException({
        code: 'ONBOARDING_TECHNICAL_FAILURE_REQUIRED',
        message: 'A recent technical failure for this step is required.',
      });
    }
  }

  async list(query: TechnicalIncidentListQuery): Promise<TechnicalIncidentListResponse> {
    const page = Math.max(1, Math.min(query.page ?? 1, 1000));
    const pageSize = Math.max(1, Math.min(query.pageSize ?? 25, 100));
    const search = query.search?.trim();
    const number =
      search && /^#?\d{1,9}$/.test(search) ? Number(search.replace('#', '')) : undefined;
    const where: Prisma.TechnicalIncidentWhereInput = {
      ...(query.scope ? { AND: SCOPES[query.scope] } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.priority ? { priority: query.priority } : {}),
      ...(query.assigneeId ? { assigneeId: query.assigneeId } : {}),
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: 'insensitive' } },
              { code: { contains: search, mode: 'insensitive' } },
              { route: { contains: search, mode: 'insensitive' } },
              ...(number ? [{ number }] : []),
              { publicCode: normalizeEntityCode(search) },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.client.technicalIncident.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: [{ status: 'asc' }, { priority: 'asc' }, { lastSeenAt: 'desc' }, { id: 'desc' }],
        include: {
          assignee: { select: MEMBER_SELECT },
          occurrences: {
            orderBy: LATEST_FIRST,
            take: 1,
            select: { application: true, onboardingStep: true, operation: true },
          },
        },
      }),
      this.prisma.client.technicalIncident.count({ where }),
    ]);
    return { items: rows.map(summary), total, page, pageSize };
  }

  async stats(): Promise<TechnicalIncidentStats> {
    const [active, critical, unassigned, resolved, occurrencesLast24Hours] = await Promise.all([
      this.prisma.client.technicalIncident.count({ where: SCOPES.active }),
      this.prisma.client.technicalIncident.count({ where: SCOPES.critical }),
      this.prisma.client.technicalIncident.count({ where: SCOPES.unassigned }),
      this.prisma.client.technicalIncident.count({ where: SCOPES.resolved }),
      this.prisma.client.technicalIncidentOccurrence.count({
        where: { createdAt: { gte: new Date(Date.now() - 86_400_000) } },
      }),
    ]);
    return { active, critical, unassigned, resolved, occurrencesLast24Hours };
  }

  async detail(id: string): Promise<TechnicalIncidentDetail> {
    const row = await this.prisma.client.technicalIncident.findUnique({
      where: entityReference(id),
      include: {
        assignee: { select: MEMBER_SELECT },
        occurrences: { take: 51, orderBy: LATEST_FIRST },
        events: {
          take: 101,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          include: {
            actor: { select: MEMBER_SELECT },
            assignee: { select: MEMBER_SELECT },
          },
        },
      },
    });
    if (!row) throw new NotFoundException({ code: 'NOT_FOUND' });
    return {
      ...summary(row),
      hasMoreOccurrences: row.occurrences.length > 50,
      hasMoreEvents: row.events.length > 100,
      occurrences: row.occurrences.slice(0, 50).map((value) => ({
        id: value.id,
        source: value.source as 'SERVER' | 'FRONTEND',
        application: resolveTechnicalApplication(
          value.application,
          row.route,
          value.onboardingStep,
        ),
        diagnostics: sanitizeDiagnostics(value.diagnostics),
        statusCode: value.statusCode,
        requestId: value.requestId,
        operation: value.operation as TechnicalIncidentDetail['occurrences'][number]['operation'],
        onboardingStep:
          value.onboardingStep as TechnicalIncidentDetail['occurrences'][number]['onboardingStep'],
        release: value.release,
        diagnosticCode: sanitizeServerDiagnosticCode(value.diagnosticCode),
        createdAt: value.createdAt.toISOString(),
      })),
      timeline: row.events.slice(0, 100).map((value) => ({
        id: value.id,
        action: value.action as TechnicalIncidentDetail['timeline'][number]['action'],
        actor: member(value.actor),
        status: value.status,
        priority: value.priority,
        assignee: member(value.assignee),
        resolutionCode: value.resolutionCode,
        note: value.note,
        createdAt: value.createdAt.toISOString(),
      })),
    };
  }

  async assignees(): Promise<{ items: TechnicalTeamMember[] }> {
    const users = await this.prisma.client.user.findMany({
      where: staffWhere(),
      select: MEMBER_SELECT,
      orderBy: [{ firstName: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    return { items: users.map((user) => member(user)!) };
  }

  async update(
    reference: string,
    input: TechnicalIncidentUpdateRequest,
    actorUserId: string,
  ): Promise<TechnicalIncidentDetail> {
    if (input.status === 'RESOLVED' && !input.resolutionCode)
      throw new BadRequestException({ code: 'INCIDENT_RESOLUTION_REQUIRED' });
    await this.transactions.run(async (tx) => {
      const identity = await tx.technicalIncident.findUnique({
        where: entityReference(reference),
        select: { id: true, fingerprint: true },
      });
      if (!identity) throw new NotFoundException({ code: 'NOT_FOUND' });
      // Reporters and operators share one lock order: fingerprint, then row.
      // Re-read after the lock so a concurrent occurrence cannot disappear
      // behind a resolution based on a state that the reporter already read.
      await lockIncidentFingerprint(tx, identity.fingerprint);
      const { id } = identity;
      const row = await tx.technicalIncident.findUnique({ where: { id } });
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND' });
      if (row.version !== input.expectedVersion)
        throw new ConflictException({ code: 'INCIDENT_VERSION_CONFLICT' });
      if (
        input.assigneeId &&
        !(await tx.user.findFirst({
          where: { id: input.assigneeId, ...staffWhere() },
          select: { id: true },
        }))
      ) {
        throw new BadRequestException({ code: 'INCIDENT_ASSIGNEE_INVALID' });
      }
      const status = input.status ?? row.status;
      const priority = input.priority ?? row.priority;
      const assigneeId = input.assigneeId === undefined ? row.assigneeId : input.assigneeId;
      const updated = await tx.technicalIncident.updateMany({
        where: { id, version: input.expectedVersion },
        data: {
          status,
          priority,
          assigneeId,
          version: { increment: 1 },
          resolvedAt: status === 'RESOLVED' ? (row.resolvedAt ?? new Date()) : null,
        },
      });
      if (updated.count !== 1) throw new ConflictException({ code: 'INCIDENT_VERSION_CONFLICT' });
      await tx.technicalIncidentEvent.create({
        data: {
          incidentId: id,
          actorUserId,
          action: 'UPDATED',
          status,
          priority,
          assigneeId,
          resolutionCode: status === 'RESOLVED' ? input.resolutionCode : null,
          note: sanitizeIncidentNote(input.note),
        },
      });
    });
    return this.detail(reference);
  }

  private async notifyResponders(incident: TechnicalIncident, tx: PrismaTx): Promise<void> {
    const responders = await tx.user.findMany({
      where: staffWhere(),
      select: {
        id: true,
        userRoles: {
          where: { role: { name: 'admin', deletedAt: null } },
          select: { roleId: true },
        },
      },
      take: 200,
    });
    for (const responder of responders)
      await this.notifications.createForUser(
        {
          userId: responder.id,
          type: 'SYSTEM',
          title: incident.title,
          body: `تحتاج التذكرة #${incident.publicCode ?? incident.number} إلى معالجة الفريق التقني.`,
          deepLink: `${responder.userRoles.length ? '/admin/technical-errors' : '/technical/incidents'}/${incident.publicCode}`,
          metadata: {
            incidentId: incident.id,
            incidentCode: incident.publicCode,
            priority: 'CRITICAL',
          },
          dedupeKey: `technical:${incident.id}:${incident.version}:${responder.id}`,
        },
        tx,
      );
  }
}

async function lockIncidentFingerprint(tx: PrismaTx, fingerprint: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`technical:${fingerprint}`}, 0))`;
}

function staffWhere(): Prisma.UserWhereInput {
  return {
    deletedAt: null,
    isActive: true,
    status: 'ACTIVE',
    userRoles: { some: { role: { name: 'technical', deletedAt: null } } },
  };
}

function member(row: MemberRow | null | undefined): TechnicalTeamMember | null {
  return row ? { id: row.id, displayName: `${row.firstName} ${row.lastName}`.trim() } : null;
}

function summary(row: IncidentRow): TechnicalIncidentSummary {
  const latest = row.occurrences?.[0];
  return {
    operation: (latest?.operation ?? null) as TechnicalIncidentSummary['operation'],
    application: resolveTechnicalApplication(
      latest?.application,
      row.route,
      latest?.onboardingStep,
    ),
    id: row.id,
    publicCode: row.publicCode,
    number: row.number,
    title: row.title,
    code: row.code as TechnicalIncidentSummary['code'],
    route: row.route,
    status: row.status,
    priority: row.priority,
    occurrenceCount: row.occurrenceCount,
    version: row.version,
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    assignee: member(row.assignee),
  };
}
