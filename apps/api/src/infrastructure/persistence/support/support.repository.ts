import { Injectable } from '@nestjs/common';
import {
  Prisma,
  type PrismaTx,
  type SupportMessage,
  type SupportTicket,
  type SupportTicketExperience,
  type SupportTicketStatus,
} from '@homeservicemarketplace/database';
import type { SupportTicketCounts, SupportStaffView } from '@homeservicemarketplace/contracts';

import { PrismaService } from '../../prisma/prisma.service';

const staffSelect = { id: true, firstName: true, lastName: true } as const;
const resolutionInclude = { resolvedBy: { select: staffSelect }, rating: true } as const;
const relations = {
  assignedTo: { select: staffSelect },
  resolutions: {
    orderBy: [{ revision: 'desc' as const }, { id: 'desc' as const }],
    include: resolutionInclude,
  },
} satisfies Prisma.SupportTicketInclude;
const detailInclude = {
  ...relations,
  messages: { orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }] },
} satisfies Prisma.SupportTicketInclude;
const adminInclude = {
  ...detailInclude,
  requester: { select: { id: true, email: true, firstName: true, lastName: true } },
} satisfies Prisma.SupportTicketInclude;
export type SupportTicketWithMessages = Prisma.SupportTicketGetPayload<{
  include: typeof detailInclude;
}>;
export type AdminSupportTicket = Prisma.SupportTicketGetPayload<{ include: typeof adminInclude }>;
export type SupportResolutionRow = SupportTicketWithMessages['resolutions'][number];
export interface SupportQueueContext {
  availableAgents: number;
  freeAgents: number;
  calculatedAt: Date;
}

@Injectable()
export class SupportRepository {
  constructor(private readonly prisma: PrismaService) {}
  private db(tx?: PrismaTx) {
    return tx ?? this.prisma.client;
  }

  createTicket(
    input: {
      requesterUserId: string;
      subject: string;
      creationKey: string;
      experience: SupportTicketExperience | null;
    },
    tx: PrismaTx,
  ): Promise<SupportTicket> {
    return tx.supportTicket.create({ data: input });
  }

  createMessage(
    input: {
      ticketId: string;
      authorUserId: string;
      authorRole: 'REQUESTER' | 'SUPPORT';
      body: string;
      idempotencyKey: string;
    },
    tx: PrismaTx,
  ): Promise<SupportMessage> {
    return tx.supportMessage.create({ data: input });
  }

  findByCreationKey(requesterUserId: string, creationKey: string, tx?: PrismaTx) {
    return this.db(tx).supportTicket.findUnique({
      where: { requesterUserId_creationKey: { requesterUserId, creationKey } },
      include: detailInclude,
    });
  }
  findOwnedDetail(ticketId: string, requesterUserId: string, tx?: PrismaTx) {
    return this.db(tx).supportTicket.findFirst({
      where: { id: ticketId, requesterUserId },
      include: detailInclude,
    });
  }
  findAdminDetail(ticketId: string, tx?: PrismaTx) {
    return this.db(tx).supportTicket.findUnique({ where: { id: ticketId }, include: adminInclude });
  }
  listOwned(requesterUserId: string, take: number, cursor: string | undefined, tx: PrismaTx) {
    return tx.supportTicket.findMany({
      where: { requesterUserId },
      take,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        ...relations,
        messages: { orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }], take: 1 },
      },
    });
  }
  listAdmin(
    status: SupportTicketStatus | undefined,
    take: number,
    cursor: string | undefined,
    tx: PrismaTx,
  ) {
    return tx.supportTicket.findMany({
      where: status ? { status } : {},
      take,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      // Keep the open inbox and its preview consistent with queuePosition, including reopens.
      orderBy:
        status === 'OPEN'
          ? [{ queueEnteredAt: 'asc' }, { ticketNumber: 'asc' }]
          : [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        ...relations,
        requester: { select: { id: true, email: true, firstName: true, lastName: true } },
        messages: { orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }], take: 1 },
      },
    });
  }
  findMessageByKey(ticketId: string, authorUserId: string, idempotencyKey: string, tx?: PrismaTx) {
    return this.db(tx).supportMessage.findUnique({
      where: { ticketId_authorUserId_idempotencyKey: { ticketId, authorUserId, idempotencyKey } },
    });
  }
  async lock(ticketId: string, tx: PrismaTx): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "SupportTicket" WHERE "id" = ${ticketId} FOR UPDATE`;
  }
  /** Operator first, ticket second: two concurrent claims cannot both see a free slot. */
  async lockOperator(actorUserId: string, tx: PrismaTx): Promise<void> {
    // Keep FK key-share reads compatible. An operator can also own a ticket;
    // blocking those FK checks could deadlock against a requester reply that
    // already holds its ticket row while this operator waits for that ticket.
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${actorUserId} FOR NO KEY UPDATE`;
  }
  update(ticketId: string, data: Prisma.SupportTicketUncheckedUpdateInput, tx: PrismaTx) {
    return tx.supportTicket.update({
      where: { id: ticketId },
      data: { ...data, revision: { increment: 1 } },
    });
  }
  activeAssignment(userId: string, tx?: PrismaTx) {
    return this.db(tx).supportTicket.findFirst({
      where: { assignedToUserId: userId, status: 'IN_PROGRESS' },
      select: { id: true },
    });
  }
  availability(userId: string, tx?: PrismaTx) {
    return this.db(tx).supportAgentAvailability.findUnique({ where: { userId } });
  }
  setAvailability(userId: string, available: boolean, tx: PrismaTx) {
    return tx.supportAgentAvailability.upsert({
      where: { userId },
      create: { userId, available, lastSeenAt: new Date() },
      update: { available, lastSeenAt: new Date() },
    });
  }
  async queueContext(
    now: Date,
    heartbeatTtlMs: number,
    tx: PrismaTx,
  ): Promise<SupportQueueContext> {
    const agents = await tx.supportAgentAvailability.findMany({
      where: {
        available: true,
        lastSeenAt: { gte: new Date(now.getTime() - heartbeatTtlMs) },
        user: {
          deletedAt: null,
          status: 'ACTIVE',
          isActive: true,
          OR: [
            { userRoles: { some: { role: { name: 'admin', deletedAt: null } } } },
            {
              staffAccount: {
                acceptedAt: { not: null },
                OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
              },
              emailVerifiedAt: { not: null },
              OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }],
              userRoles: {
                some: { role: { name: 'support_agent', isSystem: true, deletedAt: null } },
              },
            },
          ],
          AND: ['support:read', 'support:respond'].map((key) => ({
            userRoles: {
              some: {
                role: { deletedAt: null, rolePermissions: { some: { permission: { key } } } },
              },
            },
          })),
        },
      },
      select: { userId: true },
    });
    const busy = agents.length
      ? await tx.supportTicket.count({
          where: {
            assignedToUserId: { in: agents.map((agent) => agent.userId) },
            status: 'IN_PROGRESS',
          },
        })
      : 0;
    return {
      availableAgents: agents.length,
      freeAgents: Math.max(0, agents.length - busy),
      calculatedAt: now,
    };
  }
  async queuePosition(ticket: SupportTicket, tx: PrismaTx): Promise<number | null> {
    if (ticket.status !== 'OPEN') return null;
    return (
      1 +
      (await tx.supportTicket.count({
        where: {
          status: 'OPEN',
          OR: [
            { queueEnteredAt: { lt: ticket.queueEnteredAt } },
            { queueEnteredAt: ticket.queueEnteredAt, ticketNumber: { lt: ticket.ticketNumber } },
          ],
        },
      }))
    );
  }
  async counts(tx: PrismaTx, requesterUserId?: string): Promise<SupportTicketCounts> {
    const rows = await tx.supportTicket.groupBy({
      by: ['status'],
      ...(requesterUserId ? { where: { requesterUserId } } : {}),
      _count: { _all: true },
    });
    const count = (status: SupportTicketStatus) =>
      rows.find((row) => row.status === status)?._count._all ?? 0;
    const open = count('OPEN'),
      inProgress = count('IN_PROGRESS'),
      pending = count('PENDING');
    return {
      open,
      inProgress,
      pending,
      resolved: count('CLOSED'),
      unclosed: open + inProgress + pending,
    };
  }
  async assigneeCounts(tx: PrismaTx) {
    const [tickets, resolutions] = await Promise.all([
      tx.supportTicket.groupBy({
        by: ['assignedToUserId', 'status'],
        where: { status: { not: 'CLOSED' } },
        _count: { _all: true },
      }),
      tx.supportTicketResolution.groupBy({ by: ['resolvedByUserId'], _count: { _all: true } }),
    ]);
    const ids = [
      ...new Set(
        [
          ...tickets.map((row) => row.assignedToUserId),
          ...resolutions.map((row) => row.resolvedByUserId),
        ].filter((id): id is string => id !== null),
      ),
    ];
    const users = await tx.user.findMany({ where: { id: { in: ids } }, select: staffSelect });
    const groups = new Map<
      string | null,
      {
        user: SupportStaffView | null;
        open: number;
        inProgress: number;
        pending: number;
        resolved: number;
      }
    >();
    const group = (id: string | null) => {
      let found = groups.get(id);
      if (!found) {
        const user = users.find((item) => item.id === id);
        found = {
          user: user ? staffView(user) : null,
          open: 0,
          inProgress: 0,
          pending: 0,
          resolved: 0,
        };
        groups.set(id, found);
      }
      return found;
    };
    for (const row of tickets) {
      const current = group(row.assignedToUserId);
      if (row.status === 'OPEN') current.open = row._count._all;
      if (row.status === 'IN_PROGRESS') current.inProgress = row._count._all;
      if (row.status === 'PENDING') current.pending = row._count._all;
    }
    for (const row of resolutions) group(row.resolvedByUserId).resolved = row._count._all;
    return [...groups.values()].sort((a, b) =>
      (a.user?.displayName ?? '').localeCompare(b.user?.displayName ?? ''),
    );
  }
  createResolution(
    ticket: SupportTicket,
    actorUserId: string,
    summary: string | null,
    tx: PrismaTx,
  ) {
    return tx.supportTicketResolution.create({
      data: {
        ticketId: ticket.id,
        revision: ticket.revision,
        resolvedAt: ticket.closedAt ?? new Date(),
        resolvedByUserId: actorUserId,
        summary,
      },
    });
  }
  createRating(resolutionId: string, score: number, comment: string | null, tx: PrismaTx) {
    return tx.supportTicketRating.create({ data: { resolutionId, score, comment } });
  }
}

export function staffView(user: {
  id: string;
  firstName: string;
  lastName: string;
}): SupportStaffView {
  return {
    id: user.id,
    displayName: [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || 'Support',
  };
}
export function isSupportUniqueViolation(error: unknown, column: string): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002')
    return false;
  const target = (error.meta as { target?: string | string[] } | undefined)?.target;
  const columns = Array.isArray(target) ? target : typeof target === 'string' ? [target] : [];
  return columns.includes(column);
}
