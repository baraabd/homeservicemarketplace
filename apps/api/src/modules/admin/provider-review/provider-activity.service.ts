import { Injectable } from '@nestjs/common';
import {
  toMoneyWire,
  type ProviderActivityPage,
  type ProviderActivityRecord,
} from '@homeservicemarketplace/contracts';
import type { Prisma } from '@homeservicemarketplace/database';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service';
import { AppError } from '../../../shared/errors/app-error';
import { PermissionResolverService } from '../../iam/authorization/services/permission-resolver.service';
import { activityBoundary, activitySections } from './provider-activity.policy';

const PAGE_SIZE = 20;
const category = { select: { labelAr: true, labelEn: true } };
const request = { select: { category } };
const facts = { id: true, createdAt: true } as const;
const job = {
  ...facts,
  requestId: true,
  status: true,
  currency: true,
  amountScale: true,
  request,
} as const;
const plan = { ...facts, status: true, planVersion: { select: { planKey: true } } } as const;

function page<T extends { id: string; createdAt: Date }>(
  rows: T[],
  project: (row: T) => ProviderActivityRecord,
): ProviderActivityPage {
  const items = rows.slice(0, PAGE_SIZE).map(project);
  const last = items.at(-1);
  return {
    items,
    nextCursor: rows.length > PAGE_SIZE && last ? last.createdAt + '|' + last.id : null,
  };
}

function base({ id, createdAt }: { id: string; createdAt: Date }) {
  return { id, createdAt: createdAt.toISOString() };
}

function jobRecord(
  row: {
    id: string;
    createdAt: Date;
    requestId: string;
    request: { category: { labelAr: string; labelEn: string } | null };
    status: string;
    currency: string;
    amountScale: number | null;
  },
  kind: 'bookings' | 'bids',
  amount: number,
): ProviderActivityRecord {
  return {
    ...base(row),
    kind,
    requestId: row.requestId,
    category: row.request.category,
    status: row.status,
    currency: row.currency,
    amountScale: row.amountScale,
    amount,
  };
}

@Injectable()
export class ProviderActivityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionResolverService,
  ) {}

  async list(
    actorId: string,
    providerId: string,
    section: string,
    cursor?: string,
    conversationId?: string,
  ): Promise<ProviderActivityPage> {
    // The dossier's advertised sections are only presentation hints.
    const rights = await this.permissions.resolveFreshForUser(actorId);
    const kind = activitySections(rights).find((key) => key === section);
    if (!kind) throw new AppError('FORBIDDEN', 'Activity unavailable.', 403);
    const db = this.prisma.client;
    const provider = await db.providerProfile.findFirst({
      where: { id: providerId, deletedAt: null },
      select: { id: true },
    });
    if (!provider) throw new AppError('NOT_FOUND', 'Profile unavailable.', 404);

    const boundary = activityBoundary(cursor);
    const paging = {
      take: PAGE_SIZE + 1,
      orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }],
    };
    const byProvider = { providerId, deletedAt: null };
    const visibleJob = { ...byProvider, request: { deletedAt: null } };
    const financial = { providerProfileId: providerId, ...boundary };

    switch (kind) {
      case 'requests': {
        const rows = await db.serviceRequest.findMany({
          ...paging,
          where: {
            deletedAt: null,
            AND: [
              boundary,
              {
                OR: [
                  { targetProviderId: providerId },
                  { bookings: { some: byProvider } },
                  { bids: { some: byProvider } },
                ],
              },
            ],
          },
          select: { ...facts, status: true, category },
        });
        return page(rows, (r) => ({
          ...base(r),
          kind,
          requestId: r.id,
          status: r.status,
          category: r.category,
        }));
      }
      case 'bookings': {
        const rows = await db.booking.findMany({
          ...paging,
          where: { ...visibleJob, ...boundary },
          select: { ...job, priceAmount: true },
        });
        return page(rows, (r) => jobRecord(r, kind, r.priceAmount));
      }
      case 'bids': {
        const rows = await db.bid.findMany({
          ...paging,
          where: { ...visibleJob, ...boundary },
          select: { ...job, amount: true },
        });
        return page(rows, (r) => jobRecord(r, kind, r.amount));
      }
      case 'reviews': {
        const rows = await db.bookingReview.findMany({
          ...paging,
          where: { providerId, booking: visibleJob, ...boundary },
          select: { ...facts, bookingId: true, state: true, rating: true, comment: true },
        });
        return page(rows, (r) => ({
          ...base(r),
          kind,
          bookingId: r.bookingId,
          status: r.state,
          rating: r.rating,
          comment: r.comment,
        }));
      }
      case 'subscriptions': {
        const rows = await db.providerSubscription.findMany({
          ...paging,
          where: financial,
          select: {
            ...plan,
            periods: { select: { endsAt: true }, orderBy: { endsAt: 'desc' }, take: 1 },
          },
        });
        return page(rows, (r) => ({
          ...base(r),
          kind,
          status: r.status,
          planKey: r.planVersion.planKey,
          endsAt: r.periods[0]?.endsAt.toISOString() ?? null,
        }));
      }
      case 'payments': {
        const rows = await db.moneyPaymentIntent.findMany({
          ...paging,
          where: financial,
          select: { ...plan, totalMinor: true, currency: true },
        });
        return page(rows, (r) => ({
          ...base(r),
          kind,
          status: r.status,
          planKey: r.planVersion.planKey,
          total: toMoneyWire({ currency: r.currency, amountMinor: r.totalMinor }),
        }));
      }
      case 'conversations': {
        // A provider can also be a customer. Scope each read to the provider side of the
        // exact room, never to the user's other rooms or every room on a shared request.
        const room: Prisma.ConversationWhereInput = {
          deletedAt: null,
          participants: { some: { role: 'PROVIDER', providerProfileId: providerId } },
          AND: [
            { OR: [{ bookingId: null }, { booking: byProvider }] },
            { OR: [{ requestId: null }, { request: { deletedAt: null } }] },
          ],
        };
        if (conversationId) {
          const rows = await db.message.findMany({
            ...paging,
            where: { conversationId, conversation: room, deletedAt: null, ...boundary },
            select: { ...facts, body: true, senderRole: true },
          });
          return page(rows, (r) => ({
            ...base(r),
            kind: 'messages',
            body: r.body,
            senderRole: r.senderRole,
          }));
        }
        const rows = await db.conversation.findMany({
          ...paging,
          where: { ...room, ...boundary },
          select: {
            ...facts,
            requestId: true,
            bookingId: true,
            _count: { select: { messages: { where: { deletedAt: null } } } },
          },
        });
        return page(rows, (r) => ({
          ...base(r),
          kind,
          requestId: r.requestId,
          bookingId: r.bookingId,
          messageCount: r._count.messages,
        }));
      }
    }
  }
}
