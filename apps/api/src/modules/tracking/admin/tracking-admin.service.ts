import { Injectable } from '@nestjs/common';
import type {
  OrganicPostInput,
  TrackingLeadUpdate,
  TrackingLinkInput,
  TrackingRules,
  TrackingSettings,
} from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { AppConfigService } from '../../../config/app-config.service';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service';
import { AppError } from '../../../shared/errors/app-error';
import { hasCurrentAdminMembership } from '../../iam/authorization/current-admin';
import { recoveryKey } from '../tracking.privacy';
import { cleanTrackingText } from './tracking-admin.privacy';
import { recoveryAllowed, webhookStatus } from '../tracking-recovery';

export const TRACKING_READ_ACCESS = ['audit:read', 'user:read:any'] as const;
export const TRACKING_WRITE_ACCESS = [...TRACKING_READ_ACCESS, 'user:write:any'] as const;
export interface TrackingOperator {
  actorId: string;
  requestId?: string;
}

type ReadAction =
  | 'organic-posts'
  | 'search-console'
  | 'overview'
  | 'funnels'
  | 'events'
  | 'events.export'
  | 'leads'
  | 'lead.detail'
  | 'links'
  | 'config';

@Injectable()
export class TrackingAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  async recordRead(actor: TrackingOperator, action: ReadAction, targetId?: string) {
    // Fail closed before any row or CSV header leaves the API. Never copy a
    // filter, payload, contact, notes or arbitrary URL into this ledger.
    await this.prisma.client.trackingAdminAudit.create({
      data: { ...actor, action, targetId },
      select: { id: true },
    });
  }

  canManage(actor: TrackingOperator) {
    return hasCurrentAdminMembership(this.prisma.client, actor.actorId, TRACKING_WRITE_ACCESS);
  }

  private command(
    actor: TrackingOperator,
    action: string,
    write: (tx: PrismaTx) => Promise<string>,
  ) {
    return this.prisma.client.$transaction(async (tx) => {
      if (!(await hasCurrentAdminMembership(tx, actor.actorId, TRACKING_WRITE_ACCESS))) {
        throw new AppError('FORBIDDEN', 'Tracking administration requires current access.', 403);
      }
      const targetId = await write(tx);
      await tx.trackingAdminAudit.create({ data: { ...actor, action, targetId } });
      return { id: targetId };
    });
  }

  async organicCalendar(actor: TrackingOperator) {
    const [canManage, items] = await Promise.all([
      this.canManage(actor),
      this.prisma.client.organicPost.findMany({
        select: {
          week: true,
          channel: true,
          stage: true,
          plannedDay: true,
          body: true,
          destination: true,
          revision: true,
        },
        orderBy: [{ week: 'asc' }, { channel: 'asc' }],
      }),
    ]);
    return { canManage, items };
  }

  // The calendar is a shared draft book. It has no third-party credentials
  // or outbound publishing capability. A revision prevents lost edits.
  saveOrganicPost(actor: TrackingOperator, input: OrganicPostInput) {
    return this.command(actor, 'organic.' + input.stage, async (tx) => {
      const { revision, ...data } = input;
      if (!revision) {
        const [created] = await tx.organicPost.createManyAndReturn({
          data: [data],
          select: { id: true },
          skipDuplicates: true,
        });
        if (created) return created.id;
      } else {
        const [changed] = await tx.organicPost.updateManyAndReturn({
          where: { week: input.week, channel: input.channel, revision },
          data: { ...data, revision: { increment: 1 } },
          select: { id: true },
        });
        if (changed) return changed.id;
      }
      throw new AppError('CONFLICT', 'A newer version of this post exists.', 409);
    });
  }

  createLink(actor: TrackingOperator, input: TrackingLinkInput) {
    return this.command(actor, 'link.created', async (tx) => {
      const [link] = await tx.trackingLink.createManyAndReturn({
        data: [input],
        select: { id: true },
        skipDuplicates: true,
      });
      if (!link) throw new AppError('CONFLICT', 'Tracking slug already exists.', 409);
      return link.id;
    });
  }

  toggleLink(actor: TrackingOperator, id: string, isActive: boolean) {
    return this.command(actor, isActive ? 'link.enabled' : 'link.disabled', async (tx) => {
      const updated = await tx.trackingLink.updateMany({ where: { id }, data: { isActive } });
      if (!updated.count) throw new AppError('NOT_FOUND', 'Tracking link not found.', 404);
      return id;
    });
  }

  updateLead(actor: TrackingOperator, id: string, input: TrackingLeadUpdate) {
    return this.command(
      actor,
      input.requestRecovery ? 'lead.recovery' : 'lead.updated',
      async (tx) => {
        const lead = await tx.registrationLead.findFirst({
          where: { id, session: { consentGranted: true } },
          select: {
            id: true,
            sessionId: true,
            status: true,
            lastActivityAt: true,
            updatedAt: true,
            recoveryConsent: true,
            recoveryEnvelope: true,
            session: { select: { recoveryConsent: true, consentGranted: true } },
          },
        });
        if (!lead) throw new AppError('NOT_FOUND', 'Registration lead not found.', 404);
        if (lead.status === 'completed')
          throw new AppError('CONFLICT', 'Registration already completed.', 409);
        if (
          input.assignedAgentId &&
          !(await hasCurrentAdminMembership(tx, input.assignedAgentId, TRACKING_WRITE_ACCESS))
        ) {
          throw new AppError(
            'VALIDATION_ERROR',
            'Select an active registration administrator.',
            400,
          );
        }
        if (input.requestRecovery) {
          if (!recoveryAllowed({ ...lead, status: input.status ?? lead.status }, this.config)) {
            throw new AppError('CONFLICT', 'Recovery unavailable for this registration.', 409);
          }
          // The scheduled job and an agent share a per-inactivity-window key.
          await tx.trackingOutbox.createMany({
            data: [
              {
                kind: 'recovery',
                sessionId: lead.sessionId,
                leadId: id,
                idempotencyKey: recoveryKey(lead),
              },
            ],
            skipDuplicates: true,
          });
        }
        const result = await tx.registrationLead.updateMany({
          where: { id, updatedAt: lead.updatedAt, status: { not: 'completed' } },
          data: {
            status: input.status,
            assignedAgentId: input.assignedAgentId,
            adminNotes:
              input.adminNotes === undefined ? undefined : cleanTrackingText(input.adminNotes),
            // Never extend a visitor's activity window by inspecting the case.
            updatedAt: new Date(),
          },
        });
        if (!result.count)
          throw new AppError('CONFLICT', 'Registration changed. Refresh and retry.', 409);
        return id;
      },
    );
  }

  async settings(): Promise<TrackingSettings> {
    const db = this.prisma.client;
    const [rules, last, pending, deadLetters] = await Promise.all([
      db.trackingConfiguration.findUniqueOrThrow({ where: { id: 'default' } }),
      db.trackingEvent.findFirst({
        where: { eventCategory: 'app_install' },
        orderBy: { receivedAt: 'desc' },
        select: { receivedAt: true },
      }),
      db.trackingOutbox.count({ where: { deliveredAt: null, deadAt: null } }),
      db.trackingOutbox.count({ where: { deadAt: { not: null } } }),
    ]);
    const { id: _id, updatedBy: _updatedBy, updatedAt, ...values } = rules;
    return {
      ...values,
      updatedAt: updatedAt.toISOString(),
      health: {
        ...webhookStatus(this.config),
        lastMmpAt: last?.receivedAt.toISOString() ?? null,
        pending,
        deadLetters,
      },
    };
  }

  updateSettings(actor: TrackingOperator, input: TrackingRules) {
    return this.command(actor, 'config.updated', async (tx) => {
      const updated = await tx.trackingConfiguration.update({
        where: { id: 'default' },
        data: { ...input, updatedBy: actor.actorId },
        select: { id: true },
      });
      return updated.id;
    });
  }
}
