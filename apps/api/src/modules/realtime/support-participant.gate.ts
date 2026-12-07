import { Injectable } from '@nestjs/common';
import type { SupportTypingRequest } from '@homeservicemarketplace/contracts';

import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RealtimeIdentityResolver } from './realtime-identity.resolver';

export const SUPPORT_STAFF_ROOM = 'support:staff';
export const supportTicketRoom = (ticketId: string): string => `support:ticket:${ticketId}`;

export function hasSupportRead(roles: readonly string[], permissions: readonly string[]): boolean {
  return roles.includes('admin') && permissions.includes('support:read');
}

@Injectable()
export class SupportParticipantGate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly identities: RealtimeIdentityResolver,
  ) {}

  async mayRead(userId: string, ticketId: string): Promise<boolean> {
    const ticket = await this.prisma.client.supportTicket.findUnique({
      where: { id: ticketId },
      select: { requesterUserId: true },
    });
    if (!ticket) return false;
    if (ticket.requesterUserId === userId) return true;
    const identity = await this.identities.resolve(userId);
    return hasSupportRead(identity.roles, identity.permissions);
  }

  async mayType(
    userId: string,
    ticketId: string,
    role: SupportTypingRequest['authorRole'],
  ): Promise<boolean> {
    const ticket = await this.prisma.client.supportTicket.findUnique({
      where: { id: ticketId },
      select: { requesterUserId: true, assignedToUserId: true, status: true },
    });
    if (!ticket || ticket.status === 'CLOSED') return false;
    if (role === 'REQUESTER') return ticket.requesterUserId === userId;
    if (ticket.assignedToUserId !== userId) return false;
    const identity = await this.identities.resolve(userId);
    return (
      hasSupportRead(identity.roles, identity.permissions) &&
      identity.permissions.includes('support:respond')
    );
  }
}
