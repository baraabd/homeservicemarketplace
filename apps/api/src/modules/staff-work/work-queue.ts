import type { StaffArea, StaffWorkItem, StaffAction } from '@homeservicemarketplace/contracts';
import { Prisma, type PrismaTx } from '@homeservicemarketplace/database';
import { annualAmountSyp } from '../annual-plans/annual-plan-policy';
import { annualBindingScope } from '../annual-plans/shamcash.policy';
import type { SupportService } from '../support/support.service';
import { fields, item } from './work-policy';

export const PAGE = 20;
export const securityScope: Prisma.AuditEventWhereInput = {
  type: {
    in: [
      'LOGIN_FAILED',
      'LOGIN_LOCKED',
      'REFRESH_REPLAY',
      'STAFF_WORK_DENIED',
      'SESSION_REVOKED',
      'PRIMARY_ADMIN_CHANGE_DENIED',
    ],
  },
};
export function reviewScope(userId: string): Prisma.VerificationCaseWhereInput {
  return {
    state: { in: ['SUBMITTED', 'IN_REVIEW'] },
    providerProfile: { userId: { not: userId }, deletedAt: null },
    OR: [{ assignedToUserId: userId }, { assignedToUserId: null }],
  };
}
/** A queue entry never includes a requester contact, document, receipt or unrestricted audit JSON. */
export async function queue(
  tx: PrismaTx,
  userId: string,
  permissions: string[],
  area: StaffArea,
  support: SupportService,
  cursor?: string,
): Promise<StaffWorkItem[]> {
  const page = { take: PAGE + 1, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) };
  switch (area) {
    case 'support': {
      const tickets = await tx.supportTicket.findMany({
        ...page,
        where: {
          status: { not: 'CLOSED' },
          OR: [{ assignedToUserId: userId }, { assignedToUserId: null }],
        },
        orderBy: [
          { assignedToUserId: { sort: 'asc', nulls: 'last' } },
          { queueEnteredAt: 'asc' },
          { id: 'asc' },
        ],
        select: {
          id: true,
          publicCode: true,
          subject: true,
          revision: true,
          assignedToUserId: true,
          updatedAt: true,
          status: true,
        },
      });
      // Fetch text only for owned records, with a second ownership check.
      const mine = tickets.filter((t) => t.assignedToUserId === userId);
      const details = mine.length
        ? await tx.supportTicket.findMany({
            where: {
              id: { in: mine.map((t) => t.id) },
              assignedToUserId: userId,
              status: { not: 'CLOSED' },
            },
            select: {
              id: true,
              revision: true,
              status: true,
              assignedToUserId: true,
              requesterUserId: true,
              escalationRequestedAt: true,
              escalatedDisputeId: true,
              messages: {
                select: { authorRole: true, body: true },
                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                take: 30,
              },
            },
          })
        : [];
      const eligible = new Set<string>();
      for (const ticket of details)
        if (await support.mayInvite(tx, userId, ticket)) eligible.add(ticket.id);
      return tickets.map((t) => {
        const owned = details.find((d) => d.id === t.id && d.revision === t.revision);
        return item(
          t.id,
          t.publicCode,
          owned ? t.subject : '',
          t.status,
          t.updatedAt,
          owned?.messages.reverse().map((m) => ({
            label: m.authorRole === 'REQUESTER' ? 'message' : 'reply',
            value: m.body,
          })),
          owned
            ? [
                'reply',
                'ticket_context',
                ...(eligible.has(t.id) ? ['escalate' as const] : []),
                'release',
                'close',
              ]
            : t.assignedToUserId
              ? []
              : ['claim'],
          String(t.revision),
        );
      });
    }
    case 'content': {
      const rows = await tx.editorialArticle.findMany({
        take: PAGE + 1,
        ...(cursor ? { cursor: { slug: cursor }, skip: 1 } : {}),
        where: { sponsor: { equals: Prisma.DbNull }, liveVersion: null },
        orderBy: [{ updatedAt: 'desc' }, { slug: 'asc' }],
        select: {
          slug: true,
          title: true,
          category: true,
          summary: true,
          body: true,
          version: true,
          submittedAt: true,
          updatedAt: true,
        },
      });
      return rows.map((t) =>
        item(
          t.slug,
          t.title,
          t.slug,
          t.submittedAt ? 'review' : 'draft',
          t.updatedAt,
          fields({ summary: t.summary, body: t.body, category: t.category }),
          t.submittedAt ? [] : ['save_draft', 'submit_draft'],
          String(t.version),
        ),
      );
    }
    case 'verification': {
      const rows = await tx.verificationCase.findMany({
        ...page,
        where: reviewScope(userId),
        orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          state: true,
          submittedAt: true,
          updatedAt: true,
          policyVersion: true,
          providerType: true,
          country: true,
          _count: { select: { documents: true } },
        },
      });
      return rows.map((t) =>
        item(
          t.id,
          t.id.slice(-10),
          t.policyVersion,
          t.state,
          t.updatedAt,
          fields({
            providerType: t.providerType,
            country: t.country,
            evidenceCount: t._count.documents,
            createdAt: t.submittedAt,
          }),
          ['request_correction'],
        ),
      );
    }
    case 'operations': {
      const rows = await tx.booking.findMany({
        ...page,
        where: { deletedAt: null },
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        select: {
          id: true,
          publicCode: true,
          updatedAt: true,
          scheduledAt: true,
          status: true,
          request: { select: { publicCode: true } },
        },
      });
      return rows.map((t) =>
        item(
          t.id,
          t.publicCode,
          t.request.publicCode,
          t.status,
          t.updatedAt,
          fields({ scheduledAt: t.scheduledAt }),
        ),
      );
    }
    case 'analytics': {
      const since = new Date(Date.now() - 30 * 86400000);
      const [bookings, requests, providers, visits] = await Promise.all([
        tx.booking.count({ where: { deletedAt: null, createdAt: { gte: since } } }),
        tx.serviceRequest.count({ where: { deletedAt: null, createdAt: { gte: since } } }),
        tx.providerProfile.count({ where: { deletedAt: null, createdAt: { gte: since } } }),
        tx.trackingSession.count({ where: { startedAt: { gte: since } } }),
      ]);
      return [
        item(
          'metrics',
          '30d',
          '',
          '',
          new Date(),
          fields({ bookings, requests, providers, visits }),
        ),
      ];
    }
    case 'audit':
    case 'security': {
      const rows = await tx.auditEvent.findMany({
        ...page,
        where: area === 'security' ? securityScope : { type: { not: 'STAFF_WORK_ACCESS' } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true, type: true, createdAt: true },
      });
      return rows.map((t) =>
        item(
          t.id,
          t.type,
          t.id.slice(-10),
          '',
          t.createdAt,
          [],
          area === 'security' ? ['flag_event'] : [],
        ),
      );
    }
    case 'finance': {
      const rows = await tx.shamCashPaymentSubmission.findMany({
        ...page,
        where: {
          paymentIntent: {
            binding: annualBindingScope(),
            providerProfile: { userId: { not: userId } },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        select: {
          id: true,
          publicCode: true,
          createdAt: true,
          status: true,
          methodNameAr: true,
          transactionRef: true,
          paymentIntent: { select: { totalMinor: true, currency: true } },
          settlement: { select: { recordedByUserId: true, occurredAt: true } },
        },
      });
      return rows.map((t) => {
        const amountSyp = annualAmountSyp(t.paymentIntent);
        const pending = amountSyp !== null && t.status === 'pending_review';
        const review =
          pending &&
          !!t.settlement &&
          t.settlement.recordedByUserId !== userId &&
          permissions.includes('staff:finance:approve');
        const actions: StaffAction[] = review
          ? ['inspect', 'approve']
          : pending && !t.settlement && permissions.includes('staff:finance:settle')
            ? ['settle']
            : [];
        return item(
          t.id,
          t.publicCode,
          t.methodNameAr,
          t.status,
          t.createdAt,
          fields({
            amountSyp: amountSyp?.toString(),
            paidAt: t.settlement?.occurredAt,
            transactionRef: review ? t.transactionRef : null,
          }),
          actions,
          t.settlement ? '1' : '0',
        );
      });
    }
    case 'campaigns': {
      const rows = await tx.trackingLink.findMany({
        ...page,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        select: {
          id: true,
          slug: true,
          name: true,
          isActive: true,
          channel: true,
          campaign: true,
          createdAt: true,
          clicksCount: true,
          signupsCount: true,
        },
      });
      return rows.map((t) =>
        item(
          t.id,
          t.name,
          t.campaign,
          t.isActive ? 'ACTIVE' : 'INACTIVE',
          t.createdAt,
          fields({
            channel: t.channel,
            link: '/r/' + t.slug,
            clicks: t.clicksCount,
            signups: t.signupsCount,
          }),
        ),
      );
    }
    case 'catalog': {
      const rows = await tx.serviceCategory.findMany({
        ...page,
        where: { deletedAt: null, isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        select: { id: true, labelAr: true, labelEn: true, slug: true, updatedAt: true },
      });
      return rows.map((t) =>
        item(t.id, t.labelAr, t.labelEn, 'ACTIVE', t.updatedAt, fields({ slug: t.slug })),
      );
    }
    case 'roster': {
      const rows = await tx.staffAccount.findMany({
        take: PAGE + 1,
        ...(cursor ? { cursor: { userId: cursor }, skip: 1 } : {}),
        orderBy: [{ createdAt: 'desc' }, { userId: 'asc' }],
        where: { user: { deletedAt: null } },
        select: {
          userId: true,
          acceptedAt: true,
          invitationExpiresAt: true,
          expiresAt: true,
          updatedAt: true,
          user: {
            select: {
              firstName: true,
              lastName: true,
              isActive: true,
              status: true,
              userRoles: {
                where: { role: { deletedAt: null } },
                select: { role: { select: { name: true } } },
              },
            },
          },
        },
      });
      return rows.map((t) =>
        item(
          t.userId,
          [t.user.firstName, t.user.lastName].join(' '),
          '',
          !t.user.isActive || t.user.status !== 'ACTIVE'
            ? 'SUSPENDED'
            : (t.expiresAt && t.expiresAt <= new Date()) ||
                (!t.acceptedAt && t.invitationExpiresAt <= new Date())
              ? 'EXPIRED'
              : t.acceptedAt
                ? 'ACTIVE'
                : 'INVITED',
          t.updatedAt,
          fields({
            roles: t.user.userRoles
              .map((r) => r.role.name)
              .sort()
              .join(', '),
          }),
        ),
      );
    }
    // The dispute workspace has its own paginated, permission-aware projection.
    case 'disputes':
      return [];
  }
}
