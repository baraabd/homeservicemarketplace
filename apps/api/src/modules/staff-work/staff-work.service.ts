import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  StaffActionResult,
  StaffWorkResponse,
  StaffAction,
} from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { AppConfigService } from '../../config/app-config.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AppError } from '../../shared/errors/app-error';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { ShamCashService } from '../annual-plans/shamcash.service';
import { ShamCashReceiptService } from '../annual-plans/shamcash-receipt.service';
import { EditorialService } from '../editorial/editorial.service';
import { VerificationCaseWorkflowService } from '../provider/verification/case/verification-case-workflow.service';
import { SupportService, SUPPORT_HEARTBEAT_TTL_MS } from '../support/support.service';
import { activeWorker, authorizeAction, demand, fields, reads, visibleAreas } from './work-policy';
import { id, workInput, workQuery, type WorkInput } from './work-input';
import { PAGE, queue, reviewScope, securityScope } from './work-queue';

@Injectable()
export class StaffWorkService {
  constructor(
    private readonly db: PrismaService,
    private readonly config: AppConfigService,
    private readonly notices: NotificationsService,
    private readonly tickets: SupportService,
    private readonly articles: EditorialService,
    private readonly verification: VerificationCaseWorkflowService,
    private readonly payments: ShamCashService,
    private readonly receipts: ShamCashReceiptService,
  ) {}

  private async audited<T>(
    actor: AuthenticatedUser,
    action: StaffAction | 'read',
    run: () => Promise<T>,
  ): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (
        error instanceof ForbiddenException ||
        error instanceof NotFoundException ||
        (error instanceof AppError && (error.status === 403 || error.status === 404))
      ) {
        await this.db.client.auditEvent.create({
          data: { type: 'STAFF_WORK_DENIED', userId: actor.id, metadata: { action } },
        });
      }
      throw error;
    }
  }

  read(actor: AuthenticatedUser, raw: unknown): Promise<StaffWorkResponse> {
    const parsed = workQuery.safeParse(raw);
    if (!parsed.success) throw new BadRequestException();
    const { area: requested, cursor } = parsed.data;
    return this.audited(actor, 'read', () =>
      this.db.client.$transaction(async (tx: PrismaTx): Promise<StaffWorkResponse> => {
        const access = await activeWorker(tx, actor);
        const areas = visibleAreas(access.permissions);
        const area = requested ?? areas[0];
        if (!area) throw new ForbiddenException();
        demand(access.permissions, reads[area]);
        const rows = await queue(tx, actor.id, access.permissions, area, this.tickets, cursor);
        const items = rows.slice(0, PAGE);
        const actions: StaffAction[] = [];
        let available: boolean | undefined;
        if (area === 'support') {
          actions.push('availability');
          const status = await tx.supportAgentAvailability.findUnique({
            where: { userId: actor.id },
          });
          available =
            !!status?.available &&
            status.lastSeenAt.getTime() >= Date.now() - SUPPORT_HEARTBEAT_TTL_MS;
        } else if (area === 'content') actions.push('save_draft');
        else if (area === 'campaigns') actions.push('create_link');
        await tx.auditEvent.create({
          data: {
            userId: actor.id,
            type: 'STAFF_WORK_ACCESS',
            metadata: { area, count: items.length },
          },
        });
        return {
          ...access,
          areas,
          area,
          items,
          actions,
          available,
          nextCursor: rows.length > PAGE ? (items.at(-1)?.id ?? null) : null,
        };
      }),
    );
  }

  inspect(actor: AuthenticatedUser, target: string) {
    if (!id.safeParse(target).success) throw new BadRequestException();
    return this.audited(actor, 'inspect', () => this.receipts.inspectStaff(actor, target));
  }

  execute(actor: AuthenticatedUser, raw: unknown): Promise<StaffActionResult> {
    const parsed = workInput.safeParse(raw);
    if (!parsed.success) throw new BadRequestException({ code: 'INVALID_WORK_ACTION' });
    return this.audited(actor, parsed.data.action, () => this.perform(actor, parsed.data));
  }

  private async perform(actor: AuthenticatedUser, command: WorkInput): Promise<StaffActionResult> {
    switch (command.action) {
      case 'close':
      case 'escalate':
      case 'claim':
      case 'release':
      case 'reply':
        await this.tickets.workTicket(
          actor,
          command.id,
          command.version,
          command.action,
          command.action === 'reply'
            ? command.data.message
            : command.action === 'close'
              ? command.data.reason
              : undefined,
        );
        break;
      case 'availability':
        await this.tickets.setAvailability(actor.id, command.data.available, actor);
        break;
      case 'save_draft':
      case 'submit_draft':
        await this.articles.staffDraft(
          actor,
          command.id,
          { ...command.data, version: command.version },
          command.action === 'submit_draft',
        );
        break;
      case 'settle': {
        const { reason, ...statement } = command.data;
        await this.payments.staffSettlement(actor, command.id, statement, reason);
        break;
      }
      case 'approve':
        await this.payments.decide(
          actor.id,
          command.id,
          { decision: 'approve' },
          { worker: actor, reason: command.data.reason },
        );
        break;
      case 'ticket_context':
        return this.db.client.$transaction(async (tx: PrismaTx) => {
          await authorizeAction(tx, actor, command.action, command.id, command.data.reason);
          await tx.$queryRaw`SELECT id FROM "SupportTicket" WHERE id=${command.id} FOR UPDATE`;
          const ticket = await tx.supportTicket.findFirst({
            where: {
              id: command.id,
              assignedToUserId: actor.id,
              revision: command.version,
              status: { not: 'CLOSED' },
            },
            select: { publicCode: true, createdAt: true, experience: true, requesterUserId: true },
          });
          if (!ticket) throw new NotFoundException();
          // A ticket has no verified booking association. Return only aggregate context, never a guess at an order or the person's history.
          const bookings = await tx.booking.count({
            where: {
              deletedAt: null,
              ...(ticket.experience === 'PROVIDER'
                ? { provider: { userId: ticket.requesterUserId } }
                : { seekerUserId: ticket.requesterUserId }),
            },
          });
          return {
            ok: true as const,
            fields: fields({
              publicCode: ticket.publicCode,
              createdAt: ticket.createdAt,
              bookings,
            }),
            expiresAt: new Date(Date.now() + 600000).toISOString(),
          };
        });
      case 'request_correction':
        await this.db.client.$transaction(async (tx: PrismaTx) => {
          await authorizeAction(tx, actor, command.action, command.id);
          await tx.$queryRaw`SELECT id FROM "VerificationCase" WHERE id=${command.id} FOR UPDATE`;
          const current = await tx.verificationCase.findFirst({
            where: { ...reviewScope(actor.id), id: command.id },
            select: { updatedAt: true, state: true },
          });
          if (!current) throw new NotFoundException();
          if (current.updatedAt.toISOString() !== command.version) throw new ConflictException();
          await this.verification.requestAction(
            actor.id,
            {
              caseId: command.id,
              reasonCode: 'OTHER',
              note: command.data.reason,
              expectedState: current.state,
            },
            { transaction: tx },
          );
        });
        break;
      case 'flag_event':
        await this.db.client.$transaction(async (tx: PrismaTx) => {
          await authorizeAction(tx, actor, command.action, command.id, command.data.reason);
          const owner = this.config.get('PRIMARY_ADMIN_USER_ID');
          if (!owner) throw new ConflictException();
          const event = await tx.auditEvent.findFirst({
            where: { ...securityScope, id: command.id, createdAt: new Date(command.version) },
            select: { id: true, type: true },
          });
          if (!event) throw new NotFoundException();
          await this.notices.createForUser(
            {
              userId: owner,
              actorUserId: actor.id,
              type: 'SYSTEM',
              title: 'طلب مراجعة حدث أمني',
              body: 'طلب مسؤول الأمن مراجعة الحدث ' + event.type + ' · ' + event.id.slice(-10),
              deepLink: '/admin/audit',
              dedupeKey: 'staff.security:' + event.id,
            },
            tx,
          );
        });
        break;
      case 'create_link':
        return this.db.client.$transaction(async (tx: PrismaTx) => {
          const slug = 'team-' + randomUUID();
          await authorizeAction(tx, actor, command.action, slug);
          const { name, source, medium, path } = command.data;
          await tx.trackingLink.create({
            data: { slug, name, channel: source, campaign: medium, destinationUrl: path },
          });
          return { ok: true as const, fields: fields({ link: '/r/' + slug }) };
        });
    }
    return { ok: true };
  }
}
