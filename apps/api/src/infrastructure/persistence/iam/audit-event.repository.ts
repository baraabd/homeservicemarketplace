import { Injectable } from '@nestjs/common';
import type { AuditEvent, AuditEventType, PrismaTx } from '@homeservicemarketplace/database';

import { PrismaService } from '../../prisma/prisma.service';

export interface WriteAuditEventInput {
  userId: string | null;
  type: AuditEventType;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string | null;
}

@Injectable()
export class AuditEventRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(tx?: PrismaTx) {
    return tx ?? this.prisma.client;
  }

  write(input: WriteAuditEventInput, tx?: PrismaTx): Promise<AuditEvent> {
    return this.db(tx).auditEvent.create({
      data: {
        userId: input.userId,
        type: input.type,
        metadata: input.metadata as object,
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
        requestId: input.requestId,
      },
    });
  }

  // Sprint 6.6: admin-side cursor-paginated read. Filters: optional
  // `type` (exact match against AuditEventType) and optional `userId`
  // (the actor). Soft-deleted users still surface their events so
  // the audit history is preserved.
  list(
    args: {
      type?: AuditEventType;
      types?: AuditEventType[];
      requestId?: string;
      userId?: string;
      take: number;
      cursor?: string;
      createdAt?: { gte: Date; lt: Date };
    },
    tx?: PrismaTx,
  ) {
    return this.db(tx).auditEvent.findMany({
      include: {
        user: {
          select: {
            deletedAt: true,
            firstName: true,
            lastName: true,
            userRoles: {
              where: { role: { deletedAt: null } },
              select: { role: { select: { name: true } } },
              orderBy: { role: { name: 'asc' } },
            },
          },
        },
      },
      where: {
        ...(args.type ? { type: args.type } : {}),
        ...(args.types ? { AND: { type: { in: args.types } } } : {}),
        ...(args.requestId ? { requestId: args.requestId } : {}),
        ...(args.createdAt ? { createdAt: args.createdAt } : {}),
        ...(args.userId ? { userId: args.userId } : {}),
      },
      take: args.take,
      ...(args.cursor ? { cursor: { id: args.cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  // Sprint 6.2: provider-scoped audit history. Uses Prisma's JSON
  // `path` filter to match metadata.providerProfileId (the key all
  // verification mutations write — see admin-verification.service.ts).
  // Cursor-paginated by [createdAt desc, id desc] like list().
  /**
   * Sprint 9B.6 — the audit trail for ONE verification case.
   *
   * Keyed on metadata.caseId, the same JSON-path mechanism the provider trail
   * uses. A case-scoped trail is not a filtered provider trail: a provider can
   * have several cases over time, and "what happened to THIS application" is
   * the question a reviewer and an auditor both actually ask.
   */
  listForVerificationCase(
    args: { caseId: string; take: number; cursor?: string },
    tx?: PrismaTx,
  ): Promise<AuditEvent[]> {
    return this.db(tx).auditEvent.findMany({
      where: { metadata: { path: ['caseId'], equals: args.caseId } },
      take: args.take,
      ...(args.cursor ? { cursor: { id: args.cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  listForProviderProfile(
    args: { providerProfileId: string; take: number; cursor?: string },
    tx?: PrismaTx,
  ): Promise<AuditEvent[]> {
    return this.db(tx).auditEvent.findMany({
      where: {
        metadata: {
          path: ['providerProfileId'],
          equals: args.providerProfileId,
        },
      },
      take: args.take,
      ...(args.cursor ? { cursor: { id: args.cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }
}
