import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { authorizeAction } from '../staff-work/work-policy';
import { Injectable } from '@nestjs/common';
import type {
  AdminSupportSummaryResponse,
  AdminSupportTicketDetailView,
  AdminSupportTicketSummaryView,
  CloseSupportTicketRequest,
  RateSupportTicketRequest,
  SendSupportMessageResponse,
  SupportAgentAvailabilityView,
  SupportMessageView,
  SupportQueueView,
  SupportResolutionView,
  SupportTicketActions,
  SupportTicketActionRequest,
  SupportTicketDetailView,
  SupportTicketExperience,
  SupportTicketSummaryView,
} from '@homeservicemarketplace/contracts';
import { AuditEventType, Prisma, SupportTicketStatus } from '@homeservicemarketplace/database';
import type { PrismaTx, SupportMessage, SupportTicket } from '@homeservicemarketplace/database';

import {
  SupportRepository,
  isSupportUniqueViolation,
  staffView,
  type AdminSupportTicket,
  type SupportTicketWithMessages,
  type SupportResolutionRow,
  type SupportQueueContext,
} from '../../infrastructure/persistence/support/support.repository';
import { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import { AppError } from '../../shared/errors/app-error';
import { AuditService } from '../iam/audit/audit.service';
import { PermissionResolverService } from '../iam/authorization/services/permission-resolver.service';
import { NotificationsService } from '../notifications/notifications.service';
import { DisputeActivation } from '../disputes/dispute-activation';
import { WORKSPACE_PERMISSIONS } from '../disputes/workspace/workspace.policy';
import { SupportRealtimeOutbox } from './support-realtime.outbox';

const SUPPORT_READ = 'support:read';
const SUPPORT_RESPOND = 'support:respond';
const SUBJECT_MAX = 160;
const MESSAGE_MAX = 4000;
const KEY_RE = /^[A-Za-z0-9_-]{16,128}$/;
export const SUPPORT_SERVICE_MINUTES = 10;
export const SUPPORT_HEARTBEAT_TTL_MS = 90_000;
const SNAPSHOT = { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead };
type DeskAction = 'escalate' | 'claim' | 'release' | 'pending' | 'resume' | 'close' | 'reopen';

@Injectable()
export class SupportService {
  constructor(
    private readonly rollout: DisputeActivation,
    private readonly repo: SupportRepository,
    private readonly tx: TransactionRunner,
    private readonly audit: AuditService,
    private readonly permissions: PermissionResolverService,
    private readonly notifications: NotificationsService,
    private readonly realtime: SupportRealtimeOutbox,
  ) {}

  async createTicket(
    requesterUserId: string,
    input: {
      subject: string;
      message: string;
      idempotencyKey: string;
      experience?: SupportTicketExperience;
    },
  ): Promise<{ ticket: SupportTicketDetailView; replayed: boolean }> {
    const subject = normalizeText(input.subject, SUBJECT_MAX, 'A support subject is required.');
    const body = normalizeText(input.message, MESSAGE_MAX, 'A support message is required.');
    const key = normalizeKey(input.idempotencyKey);
    try {
      return await this.tx.run(async (tx) => {
        const existing = await this.repo.findByCreationKey(requesterUserId, key, tx);
        if (existing) {
          assertTicketReplay(existing, subject, body);
          return { ticket: await this.ownerView(existing, tx), replayed: true };
        }
        const ticket = await this.repo.createTicket(
          {
            requesterUserId,
            subject,
            creationKey: key,
            experience: toStoredExperience(input.experience),
          },
          tx,
        );
        const message = await this.repo.createMessage(
          {
            ticketId: ticket.id,
            authorUserId: requesterUserId,
            authorRole: 'REQUESTER',
            body,
            idempotencyKey: key,
          },
          tx,
        );
        await this.audit.record(
          {
            type: AuditEventType.SUPPORT_TICKET_CREATED,
            userId: requesterUserId,
            metadata: { supportTicketId: ticket.id, supportMessageId: message.id },
          },
          tx,
        );
        await this.announce(ticket, requesterUserId, tx);
        const detail = await this.repo.findOwnedDetail(ticket.id, requesterUserId, tx);
        if (!detail) throw new AppError('INTERNAL_ERROR', 'Failed to reload support ticket.', 500);
        return { ticket: await this.ownerView(detail, tx), replayed: false };
      });
    } catch (error) {
      if (!isSupportUniqueViolation(error, 'creationKey')) throw error;
      const existing = await this.repo.findByCreationKey(requesterUserId, key);
      if (!existing) throw error;
      assertTicketReplay(existing, subject, body);
      return { ticket: await this.detailMine(requesterUserId, existing.id), replayed: true };
    }
  }

  listMine(requesterUserId: string, limit = 25, cursor?: string) {
    return this.tx.run(async (tx) => {
      const take = boundedLimit(limit);
      const rows = await this.repo.listOwned(requesterUserId, take + 1, cursor, tx);
      const context = await this.queueContext(tx);
      const page = rows.slice(0, take);
      return {
        items: await Promise.all(page.map((row) => this.summary(row, context, tx))),
        nextCursor: rows.length > take ? (page[page.length - 1]?.id ?? null) : null,
        counts: await this.repo.counts(tx, requesterUserId),
      };
    }, SNAPSHOT);
  }

  detailMine(requesterUserId: string, ticketId: string): Promise<SupportTicketDetailView> {
    return this.tx.run(async (tx) => {
      const row = await this.repo.findOwnedDetail(ticketId, requesterUserId, tx);
      if (!row) throw notFound();
      return this.ownerView(row, tx);
    }, SNAPSHOT);
  }

  sendMine(
    requesterUserId: string,
    ticketId: string,
    input: { body: string; idempotencyKey: string },
  ): Promise<SendSupportMessageResponse> {
    return this.send(requesterUserId, ticketId, input, 'REQUESTER');
  }

  listAdmin(
    actorUserId: string,
    status: SupportTicketStatus | undefined,
    limit = 25,
    cursor?: string,
  ) {
    return this.tx.run(async (tx) => {
      await this.requireSupport(actorUserId, SUPPORT_READ, tx);
      const take = boundedLimit(limit);
      const rows = await this.repo.listAdmin(status, take + 1, cursor, tx);
      const context = await this.queueContext(tx);
      const page = rows.slice(0, take);
      return {
        items: await Promise.all(
          page.map(
            async (row): Promise<AdminSupportTicketSummaryView> => ({
              ...(await this.summary(row, context, tx)),
              requester: row.requester,
            }),
          ),
        ),
        nextCursor: rows.length > take ? (page[page.length - 1]?.id ?? null) : null,
        counts: await this.repo.counts(tx),
      };
    }, SNAPSHOT);
  }

  detailAdmin(actorUserId: string, ticketId: string): Promise<AdminSupportTicketDetailView> {
    return this.tx.run(async (tx) => {
      const rights = await this.requireSupport(actorUserId, SUPPORT_READ, tx);
      const row = await this.repo.findAdminDetail(ticketId, tx);
      if (!row) throw notFound();
      return this.adminView(row, actorUserId, rights, tx);
    }, SNAPSHOT);
  }

  summaryAdmin(actorUserId: string): Promise<AdminSupportSummaryResponse> {
    return this.tx.run(async (tx) => {
      const rights = await this.requireSupport(actorUserId, SUPPORT_READ, tx);
      return {
        counts: await this.repo.counts(tx),
        byAssignee: await this.repo.assigneeCounts(tx),
        canRespond: rights.has(SUPPORT_RESPOND),
        myAvailability: await this.availabilityView(actorUserId, rights.has(SUPPORT_RESPOND), tx),
        estimatedServiceMinutes: SUPPORT_SERVICE_MINUTES,
      };
    }, SNAPSHOT);
  }

  setAvailability(
    actorUserId: string,
    available: boolean,
    worker?: AuthenticatedUser,
  ): Promise<SupportAgentAvailabilityView> {
    if (typeof available !== 'boolean')
      throw new AppError('VALIDATION_ERROR', 'Availability must be a boolean.', 400);
    return this.tx.run(async (tx) => {
      if (worker) await authorizeAction(tx, worker, 'availability');
      await this.repo.lockOperator(actorUserId, tx);
      await this.requireSupport(actorUserId, SUPPORT_RESPOND, tx);
      const previous = await this.repo.availability(actorUserId, tx);
      await this.repo.setAvailability(actorUserId, available, tx);
      if (previous?.available !== available) {
        await this.audit.record(
          {
            type: AuditEventType.ADMIN_SUPPORT_AVAILABILITY_CHANGED,
            userId: actorUserId,
            metadata: { available },
          },
          tx,
        );
      }
      return this.availabilityView(actorUserId, true, tx);
    });
  }

  sendAdmin(
    actorUserId: string,
    ticketId: string,
    input: { body: string; idempotencyKey: string },
  ): Promise<SendSupportMessageResponse> {
    return this.send(actorUserId, ticketId, input, 'SUPPORT');
  }

  closeAdmin(actorUserId: string, ticketId: string, input: CloseSupportTicketRequest = {}) {
    return this.changeState(actorUserId, ticketId, 'close', input);
  }
  reopenAdmin(actorUserId: string, ticketId: string, input: SupportTicketActionRequest = {}) {
    return this.changeState(actorUserId, ticketId, 'reopen', input);
  }
  claimAdmin(actorUserId: string, ticketId: string, input: SupportTicketActionRequest = {}) {
    return this.changeState(actorUserId, ticketId, 'claim', input);
  }
  releaseAdmin(actorUserId: string, ticketId: string, input: SupportTicketActionRequest = {}) {
    return this.changeState(actorUserId, ticketId, 'release', input);
  }
  pendingAdmin(actorUserId: string, ticketId: string, input: SupportTicketActionRequest = {}) {
    return this.changeState(actorUserId, ticketId, 'pending', input);
  }
  resumeAdmin(actorUserId: string, ticketId: string, input: SupportTicketActionRequest = {}) {
    return this.changeState(actorUserId, ticketId, 'resume', input);
  }

  escalateAdmin(actorUserId: string, ticketId: string, input: SupportTicketActionRequest) {
    return this.changeState(actorUserId, ticketId, 'escalate', input);
  }

  async rateMine(
    requesterUserId: string,
    ticketId: string,
    input: RateSupportTicketRequest,
  ): Promise<SupportTicketDetailView> {
    if (!Number.isInteger(input.score) || input.score < 1 || input.score > 5)
      throw new AppError('VALIDATION_ERROR', 'A rating from 1 to 5 is required.', 400);
    const comment = optionalText(input.comment, 2000);
    await this.tx.run(async (tx) => {
      await this.repo.lock(ticketId, tx);
      const ticket = await this.repo.findOwnedDetail(ticketId, requesterUserId, tx);
      if (!ticket) throw notFound();
      const resolution = ticket.resolutions[0];
      if (ticket.status !== 'CLOSED' || !resolution || resolution.id !== input.resolutionId) {
        throw conflict(
          'Only the current closed resolution can be rated.',
          'SUPPORT_STALE_RESOLUTION',
        );
      }
      if (resolution.rating) {
        if (resolution.rating.score !== input.score || resolution.rating.comment !== comment)
          throw conflict(
            'Feedback for this resolution has already been submitted.',
            'SUPPORT_RATING_ALREADY_SUBMITTED',
          );
        return;
      }
      await this.repo.createRating(resolution.id, input.score, comment, tx);
      const updated = await this.repo.update(ticket.id, {}, tx);
      await this.audit.record(
        {
          type: AuditEventType.SUPPORT_FEEDBACK_SUBMITTED,
          userId: requesterUserId,
          metadata: {
            supportTicketId: ticket.id,
            supportResolutionId: resolution.id,
          },
        },
        tx,
      );
      await this.announce(updated, requesterUserId, tx);
    });
    return this.detailMine(requesterUserId, ticketId);
  }

  async mayInvite(tx: PrismaTx, operator: string, ticket: Parameters<typeof canInviteDispute>[0]) {
    return canInviteDispute(ticket, operator) && this.rollout.accepts(tx, ticket.requesterUserId);
  }
  async workTicket(
    worker: AuthenticatedUser,
    ticketId: string,
    expectedRevision: number,
    action: 'claim' | 'release' | 'reply' | 'close' | 'escalate',
    body?: string,
  ) {
    if (action === 'reply') {
      await this.send(
        worker.id,
        ticketId,
        {
          body: body ?? '',
          idempotencyKey: 'staff-reply-' + String(expectedRevision).padStart(10, '0'),
        },
        'SUPPORT',
        { worker, expectedRevision },
      );
    } else {
      await this.changeState(
        worker.id,
        ticketId,
        action,
        { expectedRevision, ...(action === 'close' ? { resolutionSummary: body } : {}) },
        worker,
      );
    }
  }

  private async send(
    authorUserId: string,
    ticketId: string,
    input: { body: string; idempotencyKey: string },
    role: 'REQUESTER' | 'SUPPORT',
    staff?: { worker: AuthenticatedUser; expectedRevision: number },
  ): Promise<SendSupportMessageResponse> {
    const body = normalizeText(input.body, MESSAGE_MAX, 'A support message is required.');
    const key = normalizeKey(input.idempotencyKey);
    try {
      return await this.tx.run(async (tx) => {
        if (staff) await authorizeAction(tx, staff.worker, 'reply', ticketId);
        if (role === 'SUPPORT') {
          await this.repo.lockOperator(authorUserId, tx);
        }
        await this.repo.lock(ticketId, tx);
        if (role === 'SUPPORT') await this.requireSupport(authorUserId, SUPPORT_RESPOND, tx);
        const ticket =
          role === 'REQUESTER'
            ? await this.repo.findOwnedDetail(ticketId, authorUserId, tx)
            : await this.repo.findAdminDetail(ticketId, tx);
        if (!ticket) throw notFound();
        if (staff) {
          if (ticket.assignedToUserId !== authorUserId) throw notFound();
          assertRevision(ticket, staff.expectedRevision);
        }
        const existing = await this.repo.findMessageByKey(ticketId, authorUserId, key, tx);
        if (existing) return replayMessage(existing, body);
        if (ticket.status === 'CLOSED')
          throw conflict('This support ticket is closed.', 'SUPPORT_TICKET_CLOSED');
        let assignment: Prisma.SupportTicketUncheckedUpdateInput = {};
        if (role === 'SUPPORT') {
          assertAssignedOrUnclaimed(ticket, authorUserId);
          await this.requireFreeSlot(authorUserId, ticket.id, tx);
          assignment = {
            status: 'IN_PROGRESS',
            assignedToUserId: authorUserId,
            assignedAt: ticket.assignedToUserId ? (ticket.assignedAt ?? new Date()) : new Date(),
          };
          if (!ticket.assignedToUserId)
            await this.audit.record(
              {
                type: AuditEventType.ADMIN_SUPPORT_ASSIGNED,
                userId: authorUserId,
                metadata: { supportTicketId: ticket.id, assignedToUserId: authorUserId },
              },
              tx,
            );
          else if (ticket.status === 'PENDING')
            await this.audit.record(
              {
                type: AuditEventType.ADMIN_SUPPORT_RESUMED,
                userId: authorUserId,
                metadata: { supportTicketId: ticket.id },
              },
              tx,
            );
        }
        const created = await this.repo.createMessage(
          { ticketId, authorUserId, authorRole: role, body, idempotencyKey: key },
          tx,
        );
        const updated = await this.repo.update(ticketId, assignment, tx);
        await this.audit.record(
          {
            type:
              role === 'SUPPORT'
                ? AuditEventType.ADMIN_SUPPORT_REPLIED
                : AuditEventType.SUPPORT_MESSAGE_SENT,
            userId: authorUserId,
            metadata: { supportTicketId: ticketId, supportMessageId: created.id },
          },
          tx,
        );
        if (role === 'SUPPORT')
          await this.notifyRequester(ticket, 'SUPPORT_REPLIED', authorUserId, tx, created.id);
        await this.announce(updated, authorUserId, tx);
        return { message: toMessage(created), replayed: false };
      });
    } catch (error) {
      if (!isSupportUniqueViolation(error, 'idempotencyKey')) throw error;
      const existing = await this.repo.findMessageByKey(ticketId, authorUserId, key);
      if (!existing) throw error;
      return replayMessage(existing, body);
    }
  }

  private async changeState(
    actorUserId: string,
    ticketId: string,
    action: DeskAction,
    input: CloseSupportTicketRequest,
    worker?: AuthenticatedUser,
  ): Promise<AdminSupportTicketDetailView> {
    const resolutionSummary = optionalText(input.resolutionSummary, MESSAGE_MAX);
    const reason = optionalText(input.reason, 1000);
    await this.tx.run(async (tx) => {
      if (worker) {
        if (
          action !== 'claim' &&
          action !== 'close' &&
          action !== 'escalate' &&
          action !== 'release'
        )
          throw notFound();
        await authorizeAction(tx, worker, action, ticketId);
      }
      await this.repo.lockOperator(actorUserId, tx);
      await this.repo.lock(ticketId, tx);
      await this.requireSupport(actorUserId, SUPPORT_RESPOND, tx);
      const ticket = await this.repo.findAdminDetail(ticketId, tx);
      if (!ticket || (worker && action !== 'claim' && ticket.assignedToUserId !== actorUserId))
        throw notFound();
      assertRevision(ticket, input.expectedRevision);
      const data: Prisma.SupportTicketUncheckedUpdateInput = {};
      let auditType: AuditEventType;
      if (action === 'claim' || action === 'resume') {
        // Deleting an operator leaves their ticket via FK SET NULL. Recover
        // that conversation explicitly without manufacturing a close/reopen
        // decision, even if its previous state was active or pending.
        const allowed =
          action === 'claim'
            ? ticket.status !== 'CLOSED' && !ticket.assignedToUserId
            : ticket.status === 'PENDING';
        if (!allowed)
          throw conflict(
            'The ticket state changed. Reload before continuing.',
            'SUPPORT_STATE_CHANGED',
          );
        assertAssignedOrUnclaimed(ticket, actorUserId);
        if (action === 'resume' && ticket.assignedToUserId !== actorUserId)
          throw conflict('Claim the ticket before resuming it.', 'SUPPORT_NOT_ASSIGNED');
        await this.requireFreeSlot(actorUserId, ticket.id, tx);
        Object.assign(data, {
          status: 'IN_PROGRESS',
          assignedToUserId: actorUserId,
          assignedAt: action === 'claim' ? new Date() : (ticket.assignedAt ?? new Date()),
        });
        auditType =
          action === 'claim'
            ? AuditEventType.ADMIN_SUPPORT_ASSIGNED
            : AuditEventType.ADMIN_SUPPORT_RESUMED;
      } else if (action === 'release') {
        if (ticket.status === 'CLOSED' || !ticket.assignedToUserId)
          throw conflict('This ticket is not assigned.', 'SUPPORT_NOT_ASSIGNED');
        if (ticket.assignedToUserId !== actorUserId && !reason)
          throw new AppError(
            'VALIDATION_ERROR',
            'A reason is required to requeue another operator’s ticket.',
            400,
          );
        Object.assign(data, {
          status: 'OPEN',
          assignedToUserId: null,
          assignedAt: null,
          queueEnteredAt: new Date(),
        });
        auditType = AuditEventType.ADMIN_SUPPORT_RELEASED;
      } else if (action === 'pending') {
        if (ticket.status !== 'IN_PROGRESS' || ticket.assignedToUserId !== actorUserId)
          throw conflict('Only your active ticket can be paused.', 'SUPPORT_NOT_ASSIGNED');
        Object.assign(data, { status: 'PENDING' });
        auditType = AuditEventType.ADMIN_SUPPORT_PENDING;
      } else if (action === 'escalate') {
        if (
          input.expectedRevision === undefined ||
          !canInviteDispute(ticket, actorUserId) ||
          !(await this.rollout.accepts(tx, ticket.requesterUserId))
        ) {
          throw conflict(
            'Escalation is unavailable for this ticket.',
            'SUPPORT_ESCALATION_UNAVAILABLE',
          );
        }
        // A support operator can invite the owner to submit, never speak on their behalf.
        data.escalationRequestedAt = new Date();
        auditType = AuditEventType.ADMIN_SUPPORT_ESCALATION_REQUESTED;
      } else if (action === 'close') {
        if (ticket.status === 'CLOSED')
          throw conflict('This support ticket is already closed.', 'SUPPORT_TICKET_CLOSED');
        assertAssignedOrUnclaimed(ticket, actorUserId);
        Object.assign(data, {
          status: 'CLOSED',
          escalationRequestedAt: ticket.escalatedDisputeId ? ticket.escalationRequestedAt : null,
          closedAt: new Date(),
          closedByUserId: actorUserId,
          assignedToUserId: actorUserId,
          assignedAt: ticket.assignedAt ?? new Date(),
        });
        auditType = AuditEventType.ADMIN_SUPPORT_CLOSED;
      } else {
        if (ticket.status !== 'CLOSED')
          throw conflict('This support ticket is already open.', 'SUPPORT_TICKET_OPEN');
        Object.assign(data, {
          status: 'OPEN',
          closedAt: null,
          closedByUserId: null,
          assignedToUserId: null,
          assignedAt: null,
          queueEnteredAt: new Date(),
        });
        auditType = AuditEventType.ADMIN_SUPPORT_REOPENED;
      }
      const updated = await this.repo.update(ticket.id, data, tx);
      const resolution =
        action === 'close'
          ? await this.repo.createResolution(updated, actorUserId, resolutionSummary, tx)
          : null;
      await this.audit.record(
        {
          type: auditType,
          userId: actorUserId,
          metadata: {
            supportTicketId: ticket.id,
            previousStatus: ticket.status,
            newStatus: updated.status,
            previousAssigneeUserId: ticket.assignedToUserId,
            assignedToUserId: updated.assignedToUserId,
            ...(resolution ? { supportResolutionId: resolution.id } : {}),
            ...(reason ? { reason } : {}),
          },
        },
        tx,
      );
      if (action === 'escalate')
        await this.notifyRequester(ticket, 'SUPPORT_ESCALATION_INVITED', actorUserId, tx);
      if (action === 'close' || action === 'reopen')
        await this.notifyRequester(
          ticket,
          action === 'close' ? 'SUPPORT_CLOSED' : 'SUPPORT_REOPENED',
          actorUserId,
          tx,
        );
      await this.announce(updated, actorUserId, tx);
    });
    return this.detailAdmin(actorUserId, ticketId);
  }

  private async requireFreeSlot(actorUserId: string, ticketId: string, tx: PrismaTx) {
    const active = await this.repo.activeAssignment(actorUserId, tx);
    if (active && active.id !== ticketId)
      throw conflict(
        'Finish or pause your active conversation before claiming another.',
        'SUPPORT_OPERATOR_BUSY',
      );
  }

  private queueContext(tx: PrismaTx) {
    return this.repo.queueContext(new Date(), SUPPORT_HEARTBEAT_TTL_MS, tx);
  }
  private async summary(
    row: SupportTicketWithMessages,
    context: SupportQueueContext,
    tx: PrismaTx,
  ): Promise<SupportTicketSummaryView> {
    const position = await this.repo.queuePosition(row, tx);
    const queue: SupportQueueView = {
      position,
      estimatedWaitMinutes:
        position !== null && context.availableAgents > 0
          ? Math.max(0, Math.ceil((position - context.freeAgents) / context.availableAgents)) *
            SUPPORT_SERVICE_MINUTES
          : null,
      serviceMinutes: SUPPORT_SERVICE_MINUTES,
      estimated: true,
      availableAgents: context.availableAgents,
      calculatedAt: context.calculatedAt.toISOString(),
    };
    return {
      id: row.id,
      publicCode: row.publicCode,
      ticketNumber: row.ticketNumber,
      revision: row.revision,
      subject: row.subject,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      closedAt: row.closedAt?.toISOString() ?? null,
      lastMessageAt: latestMessageAt(row.messages)?.toISOString() ?? null,
      assignedTo: row.assignedTo ? staffView(row.assignedTo) : null,
      queue,
      currentResolution:
        row.status === 'CLOSED' && row.resolutions[0] ? toResolution(row.resolutions[0]) : null,
    };
  }
  private async ownerView(
    row: SupportTicketWithMessages,
    tx: PrismaTx,
  ): Promise<SupportTicketDetailView> {
    return {
      ...(await this.summary(row, await this.queueContext(tx), tx)),
      escalation: escalationView(row, true),
      messages: row.messages.map(toMessage),
      resolutions: row.resolutions.map(toResolution),
      actions: {
        ...noActions(),
        canReply: row.status !== 'CLOSED',
        canRate:
          row.status === 'CLOSED' && Boolean(row.resolutions[0]) && !row.resolutions[0].rating,
      },
    };
  }
  private async adminView(
    row: AdminSupportTicket,
    actorUserId: string,
    rights: ReadonlySet<string>,
    tx: PrismaTx,
  ): Promise<AdminSupportTicketDetailView> {
    const canRespond = rights.has(SUPPORT_RESPOND);
    const active = canRespond ? await this.repo.activeAssignment(actorUserId, tx) : null;
    const free = !active || active.id === row.id;
    const own = row.assignedToUserId === actorUserId;
    const open = row.status !== 'CLOSED';
    // FK SET NULL can leave any nonclosed ticket without its former operator.
    // Expose the same explicit recovery claim as the guarded mutation path.
    const unclaimed = !row.assignedToUserId;
    return {
      ...(await this.summary(row, await this.queueContext(tx), tx)),
      requester: row.requester,
      escalation: escalationView(row, rights.has(WORKSPACE_PERMISSIONS.READ)),
      messages: row.messages.map(toMessage),
      resolutions: row.resolutions.map(toResolution),
      actions: {
        canInviteDispute:
          canRespond &&
          canInviteDispute(row, actorUserId) &&
          (await this.rollout.accepts(tx, row.requesterUserId)),
        canReply: canRespond && open && (own || unclaimed) && free,
        canClaim: canRespond && open && unclaimed && free,
        canRelease: canRespond && open && Boolean(row.assignedToUserId),
        canSetPending: canRespond && own && row.status === 'IN_PROGRESS',
        canResume: canRespond && own && row.status === 'PENDING' && free,
        canClose: canRespond && open && (own || unclaimed),
        canReopen: canRespond && !open,
        canRate: false,
      },
    };
  }
  private async availabilityView(
    actorUserId: string,
    canRespond: boolean,
    tx: PrismaTx,
  ): Promise<SupportAgentAvailabilityView> {
    const [row, active] = await Promise.all([
      this.repo.availability(actorUserId, tx),
      this.repo.activeAssignment(actorUserId, tx),
    ]);
    return {
      available: row?.available ?? false,
      effectiveAvailable:
        canRespond &&
        Boolean(row?.available) &&
        Boolean(row && row.lastSeenAt.getTime() >= Date.now() - SUPPORT_HEARTBEAT_TTL_MS),
      lastSeenAt: row?.lastSeenAt.toISOString() ?? null,
      activeTicketId: active?.id ?? null,
    };
  }
  private announce(ticket: SupportTicket, actorUserId: string, tx: PrismaTx) {
    return this.realtime.enqueue(tx, {
      ticketId: ticket.id,
      requesterUserId: ticket.requesterUserId,
      actorUserId,
      revision: ticket.revision,
    });
  }
  private async notifyRequester(
    ticket: SupportTicket,
    event: SupportNotificationEvent,
    actorUserId: string,
    tx: PrismaTx,
    supportMessageId?: string,
  ): Promise<void> {
    const copy = SUPPORT_NOTIFICATION_COPY[event];
    const base = ticket.experience === 'PROVIDER' ? '/provider/support' : '/home/support';
    await this.notifications.createForUser(
      {
        userId: ticket.requesterUserId,
        type: 'SYSTEM',
        title: copy.title,
        body: copy.body,
        deepLink: `${base}?ticket=${encodeURIComponent(ticket.id)}`,
        metadata: { supportTicketId: ticket.id, event },
        actorUserId,
        ...(supportMessageId ? { dedupeKey: `support.replied:${supportMessageId}` } : {}),
      },
      tx,
    );
  }
  private async requireSupport(actorUserId: string, permission: string, tx?: PrismaTx) {
    const rights = await this.permissions.resolveFreshForUser(actorUserId, tx);
    if (!rights.has(SUPPORT_READ) || !rights.has(permission))
      throw new AppError(
        'FORBIDDEN',
        'You do not have permission to operate support tickets.',
        403,
      );
    return rights;
  }
}

export function canInviteDispute(
  ticket: Pick<
    SupportTicket,
    | 'assignedToUserId'
    | 'requesterUserId'
    | 'status'
    | 'escalationRequestedAt'
    | 'escalatedDisputeId'
  >,
  operator: string,
) {
  return (
    ticket.assignedToUserId === operator &&
    ticket.requesterUserId !== operator &&
    ticket.status === 'IN_PROGRESS' &&
    !ticket.escalationRequestedAt &&
    !ticket.escalatedDisputeId
  );
}

function escalationView(
  ticket: SupportTicket,
  canRead: boolean,
): SupportTicketDetailView['escalation'] {
  if (ticket.escalatedDisputeId)
    return {
      status: 'LINKED',
      ...(canRead ? { disputeId: ticket.escalatedDisputeId } : {}),
    };
  return ticket.escalationRequestedAt ? { status: 'INVITED' } : undefined;
}

type SupportNotificationEvent =
  | 'SUPPORT_ESCALATION_INVITED'
  | 'SUPPORT_REPLIED'
  | 'SUPPORT_CLOSED'
  | 'SUPPORT_REOPENED';
const SUPPORT_NOTIFICATION_COPY: Record<SupportNotificationEvent, { title: string; body: string }> =
  {
    SUPPORT_ESCALATION_INVITED: {
      title: 'Review your support request',
      body: 'Open your ticket to choose whether to submit a booking dispute.',
    },
    SUPPORT_REPLIED: {
      title: 'Support replied to your request',
      body: 'Open your support ticket to read the reply.',
    },
    SUPPORT_CLOSED: {
      title: 'Your support request was closed',
      body: 'Open your support ticket to review the solution and rate your support experience.',
    },
    SUPPORT_REOPENED: {
      title: 'Your support request was reopened',
      body: 'Support reopened your ticket. Open it to continue the conversation.',
    },
  };
function toStoredExperience(
  experience: SupportTicketExperience | undefined,
): SupportTicket['experience'] {
  return experience === 'provider' ? 'PROVIDER' : experience === 'seeker' ? 'SEEKER' : null;
}
function normalizeText(raw: unknown, max: number, emptyMessage: string): string {
  if (typeof raw !== 'string') throw new AppError('VALIDATION_ERROR', emptyMessage, 400);
  const value = raw.normalize('NFC').trim();
  if (!value) throw new AppError('VALIDATION_ERROR', emptyMessage, 400);
  if ([...value].length > max)
    throw new AppError('VALIDATION_ERROR', `Text can be up to ${max} characters.`, 400);
  return value;
}
function optionalText(raw: unknown, max: number): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') throw new AppError('VALIDATION_ERROR', 'Text is required.', 400);
  const value = raw.normalize('NFC').trim();
  if (!value) return null;
  if ([...value].length > max)
    throw new AppError('VALIDATION_ERROR', `Text can be up to ${max} characters.`, 400);
  return value;
}
function normalizeKey(raw: unknown): string {
  if (typeof raw !== 'string' || !KEY_RE.test(raw))
    throw new AppError('VALIDATION_ERROR', 'A valid support submission key is required.', 400);
  return raw;
}
function assertTicketReplay(existing: SupportTicketWithMessages, subject: string, body: string) {
  if (existing.subject !== subject || existing.messages[0]?.body !== body)
    throw conflict(
      'This support submission key was already used for different content.',
      'SUPPORT_IDEMPOTENCY_CONFLICT',
    );
}
function replayMessage(existing: SupportMessage, body: string): SendSupportMessageResponse {
  if (existing.body !== body)
    throw conflict(
      'This support submission key was already used for different content.',
      'SUPPORT_IDEMPOTENCY_CONFLICT',
    );
  return { message: toMessage(existing), replayed: true };
}
function toMessage(row: SupportMessage): SupportMessageView {
  return {
    id: row.id,
    authorRole: row.authorRole,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
  };
}
function toResolution(row: SupportResolutionRow): SupportResolutionView {
  return {
    id: row.id,
    resolvedAt: row.resolvedAt.toISOString(),
    resolvedBy: row.resolvedBy ? staffView(row.resolvedBy) : null,
    summary: row.summary,
    rating: row.rating
      ? {
          score: row.rating.score,
          comment: row.rating.comment,
          createdAt: row.rating.createdAt.toISOString(),
        }
      : null,
  };
}
function latestMessageAt(messages: SupportMessage[]): Date | null {
  return messages.reduce<Date | null>(
    (latest, item) => (!latest || item.createdAt > latest ? item.createdAt : latest),
    null,
  );
}
function noActions(): SupportTicketActions {
  return {
    canReply: false,
    canClaim: false,
    canRelease: false,
    canSetPending: false,
    canResume: false,
    canClose: false,
    canReopen: false,
    canRate: false,
  };
}
function assertRevision(ticket: SupportTicket, expected: number | undefined) {
  if (expected !== undefined && (!Number.isInteger(expected) || expected < 0))
    throw new AppError('VALIDATION_ERROR', 'A nonnegative revision is required.', 400);
  if (expected !== undefined && ticket.revision !== expected)
    throw conflict('The ticket changed. Refresh before deciding.', 'SUPPORT_STALE_REVISION');
}
function assertAssignedOrUnclaimed(ticket: SupportTicket, actorUserId: string) {
  if (ticket.assignedToUserId && ticket.assignedToUserId !== actorUserId)
    throw conflict(
      'Another support operator owns this ticket. Requeue it with a reason before claiming it.',
      'SUPPORT_ASSIGNED_TO_ANOTHER',
    );
}
function boundedLimit(limit: number) {
  return Math.min(Math.max(limit, 1), 100);
}
function notFound() {
  return new AppError('NOT_FOUND', 'Support ticket not found.', 404);
}
function conflict(message: string, reason: string) {
  return new AppError('CONFLICT', message, 409, { reason });
}
