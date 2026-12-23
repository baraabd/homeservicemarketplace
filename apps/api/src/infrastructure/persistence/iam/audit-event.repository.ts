import { Injectable } from '@nestjs/common';
import {
  Prisma,
  type AuditEvent,
  type AuditEventType,
  type PrismaTx,
} from '@homeservicemarketplace/database';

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

  // Page first, then project only the permitted actor fields in the same
  // snapshot. An archived user keeps their history without a name or roles.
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
    const filters: Prisma.Sql[] = [];
    if (args.type) filters.push(Prisma.sql`a."type" = ${args.type}::"AuditEventType"`);
    if (args.types) {
      filters.push(
        args.types.length
          ? Prisma.sql`a."type" IN (${Prisma.join(args.types.map((type) => Prisma.sql`${type}::"AuditEventType"`))})`
          : Prisma.sql`FALSE`,
      );
    }
    if (args.requestId) filters.push(Prisma.sql`a."requestId" = ${args.requestId}`);
    if (args.userId) filters.push(Prisma.sql`a."userId" = ${args.userId}`);
    if (args.createdAt) {
      // Prisma stores DateTime as UTC timestamp without time zone. Convert the
      // bound instants, never the indexed column or the server's local day.
      filters.push(Prisma.sql`a."createdAt" >= (${args.createdAt.gte}::timestamptz AT TIME ZONE 'UTC')
        AND a."createdAt" < (${args.createdAt.lt}::timestamptz AT TIME ZONE 'UTC')`);
    }
    if (args.cursor) {
      filters.push(Prisma.sql`(a."createdAt", a.id) < (
        SELECT c."createdAt", c.id FROM "AuditEvent" c WHERE c.id = ${args.cursor}
      )`);
    }

    // Return the enum label as text to avoid a pg_type lookup on cold connections.
    // Keep the filters above on the indexed AuditEventType column.
    return this.db(tx).$queryRaw<
      Array<AuditEvent & { actorName: string | null; actorRoles: string[] }>
    >(Prisma.sql`
      SELECT page.*,
             NULLIF(trim(concat_ws(' ', u."firstName", u."lastName")), '') AS "actorName",
             ARRAY(
               SELECT r.name FROM "UserRole" ur
               JOIN "Role" r ON r.id = ur."roleId" AND r."deletedAt" IS NULL
               WHERE ur."userId" = u.id ORDER BY r.name
             ) AS "actorRoles"
      FROM (
        SELECT a.id, a."userId", a."type"::text AS "type", a.metadata, a."ipAddress", a."userAgent",
               a."requestId", a."createdAt"
        FROM "AuditEvent" a
        ${filters.length ? Prisma.sql`WHERE ${Prisma.join(filters, ' AND ')}` : Prisma.empty}
        ORDER BY a."createdAt" DESC, a.id DESC
        LIMIT ${args.take}
      ) page
      LEFT JOIN "User" u ON u.id = page."userId" AND u."deletedAt" IS NULL
      ORDER BY page."createdAt" DESC, page.id DESC
    `);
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
