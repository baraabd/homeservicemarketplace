import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type {
  ActivityCaseReview,
  ActivityChatRead,
  ActivityDraftRead,
} from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { AppConfigService } from '../../../config/app-config.service';
import { TransactionRunner } from '../../../infrastructure/prisma/transaction.runner';
import { AppError } from '../../../shared/errors/app-error';
import { WorkspaceCipher } from '../../disputes/workspace/workspace-cipher.service';
import type { AuthenticatedUser } from '../../iam/authentication/types/authenticated-user';
import { assertPrimaryAdmin } from '../../iam/authorization/primary-admin';
import { hasCurrentAdminMembership } from '../../iam/authorization/current-admin';
import { AdminAuditService } from '../admin-audit.service';
import { chatRows, liveChat } from './activity-relations';
import { sql } from './activity-filters';
import { activityBoundary } from '../provider-review/provider-activity.policy';
import {
  accessInput,
  accessPermissions,
  assertReviewer,
  forbidden,
  inaccessible,
  parseAccess,
  reviewScope,
  roomScope,
} from './access.policy';
import { checkReference, currentGrant, issueGrant, resolveReference } from './access.grants';
import {
  activityCursor,
  activityPage,
  activityPageSize,
  auditPage,
  authorFields,
  authorName,
  recordAccess,
} from './access.audit';

type ReviewScope = Awaited<ReturnType<typeof reviewScope>>;

@Injectable()
export class ActivityAccessService {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly audit: AdminAuditService,
    private readonly config: AppConfigService,
    private readonly cipher: WorkspaceCipher,
  ) {}

  private authorized<T>(
    actor: AuthenticatedUser,
    permissions: string[],
    work: (tx: PrismaTx) => Promise<T>,
  ) {
    return this.transactions.run(async (tx) => {
      await assertReviewer(tx, actor, permissions);
      return work(tx);
    });
  }

  chat(actor: AuthenticatedUser, id: string, raw: unknown): Promise<ActivityChatRead> {
    const input = parseAccess(accessInput.chat, raw);
    const target = {
      targetType: 'CHAT' as const,
      targetId: parseAccess(accessInput.identifier, id),
    };
    return this.authorized(actor, accessPermissions.chat, async (tx) => {
      const continuation = 'grantId' in input;
      const request = continuation
        ? { existing: await currentGrant(tx, actor, input.grantId, target) }
        : { opening: await resolveReference(tx, input) };
      const access = request.existing ?? request.opening;
      const scope = await roomScope(tx, actor.id, id);
      await checkReference(tx, actor.id, scope, access);
      const grant = request.existing ?? (await issueGrant(tx, actor, target, access));
      const search = continuation ? input.query?.replace(/[\\%_]/g, '\\$&') : undefined;
      const rows = await tx.message.findMany({
        ...activityPage,
        where: {
          conversationId: id,
          deletedAt: null,
          conversation: { deletedAt: null },
          ...activityBoundary(continuation ? input.cursor : undefined),
          ...(search ? { body: { contains: search, mode: 'insensitive' } } : {}),
        },
        select: {
          id: true,
          body: true,
          senderRole: true,
          createdAt: true,
          photo: { select: { messageId: true } },
        },
      });
      await recordAccess(this.audit, tx, actor.id, continuation ? 'READ' : 'OPEN', target, {
        reason: access.reason,
        reference: access.reference,
        expiresAt: grant.expiresAt,
      });
      if (grant.expiresAt.getTime() <= Date.now()) forbidden();
      return {
        grantId: grant.id,
        ...(access.reason === 'DISPUTE' ? { disputeId: access.reference } : {}),
        expiresAt: grant.expiresAt.toISOString(),
        items: rows
          .slice(0, activityPageSize)
          .reverse()
          .map((row) => ({
            id: row.id,
            body: row.body,
            senderRole: row.senderRole,
            createdAt: row.createdAt.toISOString(),
            hasPhoto: !!row.photo,
          })),
        nextCursor: activityCursor(rows),
      };
    });
  }

  draft(actor: AuthenticatedUser, id: string, raw: unknown): Promise<ActivityDraftRead> {
    const input = parseAccess(accessInput.draft, raw);
    const target = {
      targetType: 'DRAFT' as const,
      targetId: parseAccess(accessInput.identifier, id),
    };
    return this.authorized(actor, accessPermissions.draft, async (tx) => {
      await assertPrimaryAdmin(actor.id, tx, this.config);
      const row = await tx.requestIntakeDraft.findFirst({
        where: {
          id,
          status: { in: ['DRAFT', 'REVIEWED'] },
          snapshot: null,
          user: { deletedAt: null },
        },
        select: { userId: true, description: true, specialty: true, workType: true },
      });
      if (!row || row.userId === actor.id) inaccessible();
      const resolved = await resolveReference(tx, input);
      await checkReference(tx, actor.id, { bookingId: null, parties: [row.userId] }, resolved);
      const grant = await issueGrant(tx, actor, target, resolved);
      await recordAccess(this.audit, tx, actor.id, 'OPEN', target, {
        ...resolved,
        expiresAt: grant.expiresAt,
      });
      return {
        grantId: grant.id,
        expiresAt: grant.expiresAt.toISOString(),
        description: row.description,
        specialty: row.specialty,
        workType: row.workType,
      };
    });
  }

  close(actor: AuthenticatedUser, raw: unknown) {
    const { grantId } = parseAccess(accessInput.close, raw);
    return this.authorized(actor, accessPermissions.base, async (tx) => {
      const grant = await currentGrant(tx, actor, grantId);
      await tx.adminActivityGrant.delete({ where: { id: grant.id } });
      await recordAccess(this.audit, tx, actor.id, 'CLOSE', grant, grant);
      return { closed: true };
    });
  }

  history(actor: AuthenticatedUser, raw: unknown) {
    const { cursor } = parseAccess(accessInput.audit, raw);
    return this.authorized(actor, accessPermissions.audit, (tx) => auditPage(tx, cursor));
  }

  review(actor: AuthenticatedUser, id: string) {
    const target = { targetId: parseAccess(accessInput.identifier, id), targetType: 'DISPUTE' };
    return this.authorized(actor, accessPermissions.review, async (tx) => {
      const scope = await reviewScope(tx, actor.id, id);
      await recordAccess(this.audit, tx, actor.id, 'REVIEW', target);
      return this.caseView(tx, actor.id, id, scope);
    });
  }

  note(actor: AuthenticatedUser, id: string, raw: unknown) {
    const { body } = parseAccess(accessInput.note, raw);
    const target = { targetId: parseAccess(accessInput.identifier, id), targetType: 'DISPUTE' };
    return this.authorized(actor, accessPermissions.note, async (tx) => {
      const scope = await reviewScope(tx, actor.id, id, true);
      const noteId = randomUUID();
      const contentCipher = this.cipher.encode(body, noteContext(id, actor.id, noteId));
      await tx.adminReviewNote.create({
        data: { id: noteId, disputeId: id, authorId: actor.id, contentCipher },
      });
      await recordAccess(this.audit, tx, actor.id, 'NOTE', target, undefined, { noteId });
      return this.caseView(tx, actor.id, id, scope);
    });
  }

  pin(actor: AuthenticatedUser, id: string, raw: unknown) {
    const { conversationId, messageId, grantId, pinned } = parseAccess(accessInput.pin, raw);
    const target = { targetId: parseAccess(accessInput.identifier, id), targetType: 'DISPUTE' };
    return this.authorized(actor, accessPermissions.pin, async (tx) => {
      const grant = await currentGrant(tx, actor, grantId, {
        targetType: 'CHAT',
        targetId: conversationId,
      });
      if (grant.reason !== 'DISPUTE' || grant.reference !== id) forbidden();
      const scope = await reviewScope(tx, actor.id, id, true);
      const room = await roomScope(tx, actor.id, conversationId);
      if (room.bookingId !== scope.bookingId) forbidden();
      const message = await tx.message.findFirst({
        where: {
          id: messageId,
          conversationId,
          deletedAt: null,
          conversation: { bookingId: scope.bookingId, deletedAt: null },
        },
        select: { id: true },
      });
      if (!message) inaccessible();
      const key = { disputeId: id, messageId };
      if (pinned) {
        await tx.adminReviewPin.upsert({
          where: { disputeId_messageId: key },
          create: { ...key, authorId: actor.id },
          update: {},
        });
      } else {
        await tx.adminReviewPin.deleteMany({ where: key });
      }
      await recordAccess(this.audit, tx, actor.id, pinned ? 'PIN' : 'UNPIN', target, grant, {
        messageId,
        conversationId,
      });
      const result = await this.caseView(tx, actor.id, id, scope);
      if (grant.expiresAt.getTime() <= Date.now()) forbidden();
      return result;
    });
  }

  private async caseView(
    tx: PrismaTx,
    actorId: string,
    id: string,
    scope: ReviewScope,
  ): Promise<ActivityCaseReview> {
    const showPins = await hasCurrentAdminMembership(tx, actorId, accessPermissions.chat);
    const pins = showPins
      ? await tx.adminReviewPin.findMany({
          where: {
            disputeId: id,
            message: {
              deletedAt: null,
              conversation: { bookingId: scope.bookingId, deletedAt: null },
            },
          },
          orderBy: [{ createdAt: 'desc' }, { messageId: 'desc' }],
          select: {
            messageId: true,
            createdAt: true,
            message: {
              select: { conversationId: true, conversation: { select: { publicCode: true } } },
            },
            author: { select: authorFields },
          },
        })
      : [];
    // A pin never confers access. Re-check the current participants and
    // booking link before disclosing even a reference to the conversation.
    const rooms = pins.length
      ? await tx.$queryRaw<{ id: string }[]>(
          sql`SELECT c.id FROM ${chatRows} WHERE ${liveChat} AND k.id=${scope.bookingId}
        AND u.id<>${actorId} AND pu.id<>${actorId}`,
        )
      : [];
    const visibleRooms = new Set(rooms.map((room) => room.id));
    let notesAvailable = true;
    try {
      this.cipher.ready();
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== 'DEPENDENCY_UNAVAILABLE') throw error;
      notesAvailable = false;
    }
    const notes = notesAvailable
      ? await tx.adminReviewNote.findMany({
          where: { disputeId: id },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: {
            id: true,
            authorId: true,
            createdAt: true,
            contentCipher: true,
            author: { select: authorFields },
          },
        })
      : [];
    return {
      canWrite: scope.canWrite,
      notesAvailable,
      pins: pins
        .filter((pin) => visibleRooms.has(pin.message.conversationId))
        .map((pin) => ({
          messageId: pin.messageId,
          conversationId: pin.message.conversationId,
          conversationCode: pin.message.conversation.publicCode,
          authorName: authorName(pin.author),
          createdAt: pin.createdAt.toISOString(),
        })),
      notes: notes.map((note) => ({
        id: note.id,
        authorName: authorName(note.author),
        createdAt: note.createdAt.toISOString(),
        body: this.cipher.decode<string>(
          note.contentCipher,
          noteContext(id, note.authorId, note.id),
        ),
      })),
    };
  }
}

function noteContext(disputeId: string, authorId: string, noteId: string) {
  return 'review-note:' + disputeId + ':' + authorId + ':' + noteId;
}
