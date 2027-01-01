import { entityReference } from '../../../shared/identity/entity-reference';
import { Injectable } from '@nestjs/common';
import type {
  TrackingEventItem,
  TrackingLead,
  TrackingLeadDetail,
  TrackingList,
} from '@homeservicemarketplace/contracts';
import { Prisma } from '@homeservicemarketplace/database';
import { AppConfigService } from '../../../config/app-config.service';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service';
import { AppError } from '../../../shared/errors/app-error';
import { recoveryKey } from '../tracking.privacy';
import {
  cleanTrackingText,
  publicContext,
  CSV_HEADER,
  eventCsvLine,
  publicProperties,
} from './tracking-admin.privacy';
import { cursorFor, cursorPosition, type AdminQuery } from './tracking-admin.validation';
import {
  eventCampaign,
  eventPlatform,
  eventSource,
  facets,
  stalledLead,
  utcTimestamp,
} from './tracking-filters';
import { recoveryAllowed } from '../tracking-recovery';

type EventRow = Omit<TrackingEventItem, 'occurredAt' | 'properties'> & {
  occurredAt: Date;
  properties: Prisma.JsonValue;
  context: Prisma.JsonValue;
};

function eventConditions(q: AdminQuery, sessionId?: string) {
  // A lead timeline includes every retained page and signal in that session,
  // even when a shared dashboard date range covers only part of the journey.
  const conditions = sessionId
    ? [Prisma.sql`s.consent_granted AND e.session_id = ${sessionId}`]
    : [
        facets(q, 'event'),
        Prisma.sql`e.occurred_at >= ${utcTimestamp(q.from)} AND e.occurred_at < ${utcTimestamp(q.until)}`,
      ];
  if (!sessionId) {
    if (q.category) conditions.push(Prisma.sql`e.event_category = ${q.category}`);
    if (q.eventName) conditions.push(Prisma.sql`e.event_name = ${q.eventName}`);
    if (q.search) {
      // Literal substring matching; wildcard characters have no special meaning.
      conditions.push(Prisma.sql`(e.session_id = ${q.search} OR e.user_id = ${q.search}
        OR strpos(lower(${eventCampaign}),lower(${q.search})) > 0)`);
    }
  }
  if (q.cursor) {
    const { at, id } = cursorPosition(q.cursor);
    conditions.push(
      sessionId
        ? Prisma.sql`(e.occurred_at,e.id) > (${utcTimestamp(at)},${id})`
        : Prisma.sql`(e.occurred_at,e.id) < (${utcTimestamp(at)},${id})`,
    );
  }
  return Prisma.join(conditions, ' AND ');
}

function presentEvent({ context, ...row }: EventRow): TrackingEventItem {
  return {
    ...row,
    occurredAt: row.occurredAt.toISOString(),
    properties: { ...publicContext(context), ...publicProperties(row.properties) },
    pagePath: row.pagePath ? cleanTrackingText(row.pagePath.split(/[?#]/)[0]) : null,
    source: row.source ? cleanTrackingText(row.source) : null,
    campaign: row.campaign ? cleanTrackingText(row.campaign) : null,
  };
}

const leadSelect = {
  publicCode: true,
  id: true,
  sessionId: true,
  userId: true,
  role: true,
  contactMasked: true,
  status: true,
  lastCompletedStep: true,
  currentStep: true,
  hasTechnicalError: true,
  errorCount: true,
  lastErrorSummary: true,
  frictionReason: true,
  helpRequested: true,
  assignedAgentId: true,
  startedAt: true,
  lastActivityAt: true,
} satisfies Prisma.RegistrationLeadSelect;

type LeadRow = Prisma.RegistrationLeadGetPayload<{ select: typeof leadSelect }>;

function presentLead(row: LeadRow): TrackingLead {
  return {
    id: row.id,
    publicCode: row.publicCode,
    sessionId: row.sessionId,
    userId: row.userId,
    role: row.role,
    contactMasked: row.contactMasked,
    status: row.status,
    lastCompletedStep: row.lastCompletedStep,
    currentStep: row.currentStep,
    hasTechnicalError: row.hasTechnicalError,
    errorCount: row.errorCount,
    lastErrorSummary: row.lastErrorSummary ? cleanTrackingText(row.lastErrorSummary) : null,
    frictionReason: row.frictionReason,
    helpRequested: row.helpRequested,
    assignedAgentId: row.assignedAgentId,
    startedAt: row.startedAt.toISOString(),
    lastActivityAt: row.lastActivityAt.toISOString(),
  };
}

function leadConditions(q: AdminQuery) {
  const clauses = [
    facets(q, 'lead'),
    Prisma.sql`l.last_activity_at >= ${utcTimestamp(q.from)} AND l.last_activity_at < ${utcTimestamp(q.until)}`,
  ];
  if (q.search) {
    const reference = entityReference(q.search);
    if (reference.publicCode) clauses.push(Prisma.sql`l.public_code = ${reference.publicCode}`);
  }
  if (q.step) clauses.push(Prisma.sql`l.current_step = ${q.step}`);
  if (q.reason) clauses.push(Prisma.sql`l.friction_reason = ${q.reason}`);
  if (q.status !== 'completed') clauses.push(Prisma.sql`l.status <> 'completed'`);
  if (q.status === 'error') clauses.push(Prisma.sql`l.has_technical_error`);
  else if (q.status === 'help_requested') clauses.push(Prisma.sql`l.help_requested`);
  else if (q.status === 'stalled') clauses.push(stalledLead);
  else if (q.status) clauses.push(Prisma.sql`l.status = ${q.status}`);
  if (q.cursor) {
    const { at, id } = cursorPosition(q.cursor);
    clauses.push(Prisma.sql`(l.status='needs_help',l.last_activity_at,l.id) <
      (${q.cursor.startsWith('h-')},${utcTimestamp(at)},${id})`);
  }
  return Prisma.join(clauses, ' AND ');
}

@Injectable()
export class TrackingExplorerRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  async events(q: AdminQuery, sessionId?: string): Promise<TrackingList<TrackingEventItem>> {
    const order = sessionId
      ? Prisma.sql`e.occurred_at ASC,e.id ASC`
      : Prisma.sql`e.occurred_at DESC,e.id DESC`;
    const rows = await this.prisma.client.$queryRaw<EventRow[]>(Prisma.sql`
      SELECT e.id, e.session_id AS "sessionId", e.user_id AS "userId", e.lead_id AS "leadId",
        e.link_id AS "linkId", e.role, ${eventPlatform} AS platform, e.event_name AS "eventName",
        e.event_category AS "eventCategory", e.occurred_at AS "occurredAt",
        e.page_path AS "pagePath", e.step_name AS "stepName", e.properties, e.context,
        ${eventSource} AS source, ${eventCampaign} AS campaign
      FROM tracking_events e JOIN tracking_sessions s ON s.id=e.session_id
      WHERE ${eventConditions(q, sessionId)} ORDER BY ${order} LIMIT ${q.limit + 1}
    `);
    const last = rows[q.limit - 1];
    return {
      items: rows.slice(0, q.limit).map(presentEvent),
      nextCursor: rows.length > q.limit ? cursorFor(last.occurredAt, last.id) : null,
    };
  }

  async *csv(q: AdminQuery) {
    // Restart at the top even if the viewer is currently on a later page.
    // Read one bounded page per pull so a slow client cannot buffer a report.
    let cursor: string | undefined;
    yield CSV_HEADER;
    do {
      const page = await this.events({ ...q, cursor, limit: 500 });
      for (const event of page.items) yield eventCsvLine(event);
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
  }

  async leads(q: AdminQuery): Promise<TrackingList<TrackingLead>> {
    const rows = await this.prisma.client.$queryRaw<LeadRow[]>(Prisma.sql`
      SELECT l.id, l.public_code AS "publicCode", l.session_id AS "sessionId", l.user_id AS "userId", l.role, l.contact_masked AS "contactMasked",
        l.status, l.last_completed_step AS "lastCompletedStep", l.current_step AS "currentStep",
        l.has_technical_error AS "hasTechnicalError", l.error_count AS "errorCount",
        l.last_error_summary AS "lastErrorSummary", l.friction_reason AS "frictionReason",
        l.help_requested AS "helpRequested", l.assigned_agent_id AS "assignedAgentId",
        l.started_at AS "startedAt", l.last_activity_at AS "lastActivityAt"
      FROM registration_leads l JOIN tracking_sessions s ON s.id=l.session_id
      WHERE ${leadConditions(q)}
      ORDER BY (l.status='needs_help') DESC,l.last_activity_at DESC,l.id DESC LIMIT ${q.limit + 1}
    `);
    const last = rows[q.limit - 1];
    return {
      items: rows.slice(0, q.limit).map(presentLead),
      nextCursor:
        rows.length > q.limit
          ? (last.status === 'needs_help' ? 'h-' : '') + cursorFor(last.lastActivityAt, last.id)
          : null,
    };
  }

  async detail(id: string, q: AdminQuery): Promise<TrackingLeadDetail> {
    const lead = await this.prisma.client.registrationLead.findFirst({
      where: { ...entityReference(id), session: { consentGranted: true } },
      select: {
        ...leadSelect,
        recoveryConsent: true,
        recoveryEnvelope: true,
        adminNotes: true,
        session: { select: { consentGranted: true, recoveryConsent: true } },
      },
    });
    if (!lead) throw new AppError('NOT_FOUND', 'Registration lead not found.', 404);
    const canRecover =
      recoveryAllowed(lead, this.config) &&
      !(await this.prisma.client.trackingOutbox.findUnique({
        where: { idempotencyKey: recoveryKey(lead) },
        select: { id: true },
      }));
    return {
      ...presentLead(lead),
      adminNotes: lead.adminNotes ? cleanTrackingText(lead.adminNotes) : null,
      canRecover,
      timeline: await this.events(q, lead.sessionId),
    };
  }
}
