import { Inject, Injectable } from '@nestjs/common';
import type { OutboxEvent, PrismaTx, Prisma } from '@homeservicemarketplace/database';
import { z } from 'zod';

import { mailLocale } from '../../../infrastructure/mail/mail-locale';
import { MAIL_PORT, MailPort } from '../../../infrastructure/mail/mail.port';
import {
  marketplaceRecipient,
  openRequest,
  pendingOffer,
  acceptedBooking,
} from '../../../infrastructure/mail/marketplace-recipient';
import type { MarketplaceVars } from '../../../infrastructure/mail/templates/marketplace/definition';
import { OutboxPermanentError } from '../../../infrastructure/outbox/outbox.errors';
import type {
  OutboxHandler,
  OutboxHandlerResult,
} from '../../../infrastructure/outbox/outbox.handler';
import { OutboxEventType } from '../../../infrastructure/outbox/outbox.tokens';
import { MARKETPLACE_EVENT, isMarketplacePayload, type MarketplacePayload } from './events';

const ADMIN_PAGE = 'marketplace.notification.admin-page.v1';
const PAGE_SIZE = 15;
const VALIDITY_MS = 24 * 60 * 60_000;
const contacts = {
  id: true,
  email: true,
  emailVerifiedAt: true,
  mailPreference: { select: { locale: true } },
  phoneNumber: true,
  phoneVerifiedAt: true,
} as const;
type Recipient = Prisma.UserGetPayload<{ select: typeof contacts }>;
type Participant = { userId: string; vars: MarketplaceVars };
type Audience = { participants: Participant[]; admin: MarketplaceVars };
const page = z
  .object({
    after: z.string().min(1).max(128),
    source: z.custom<MarketplacePayload>(isMarketplacePayload),
    expiresAt: z.number().int().positive(),
  })
  .strict();

function sourceOf(event: OutboxEvent) {
  if (event.eventType === ADMIN_PAGE) {
    const parsed = page.safeParse(event.payload);
    if (parsed.success) return parsed.data;
  } else {
    const expiresAt = event.createdAt.getTime() + VALIDITY_MS;
    if (event.eventType === OutboxEventType.REQUEST_AVAILABLE) {
      // Only the original publication needs a confirmation. Reopening an
      // existing request can cause a second request.available announcement.
      const payload = event.payload;
      if (
        !payload ||
        typeof payload !== 'object' ||
        Array.isArray(payload) ||
        'reopenEventId' in payload ||
        payload.requestId !== event.aggregateId
      )
        return null;
      return {
        source: { event: 'published' as const, requestId: event.aggregateId },
        expiresAt,
        after: null,
      };
    }
    if (event.eventType === MARKETPLACE_EVENT && isMarketplacePayload(event.payload)) {
      return { source: event.payload, expiresAt, after: null };
    }
  }
  throw new OutboxPermanentError('Invalid marketplace notification');
}

/** Use the persisted relationships, never actor/contact fields supplied by a caller.
 * A withdrawn offer or cancelled job no longer has a useful call to action. */
async function resolveAudience(tx: PrismaTx, source: MarketplacePayload): Promise<Audience | null> {
  const { event } = source;
  switch (event) {
    case 'registered':
      return {
        participants: [{ userId: source.userId, vars: { event, audience: source.registeredAs } }],
        admin: { event, audience: 'admin', registeredAs: source.registeredAs },
      };
    case 'published': {
      const request = await tx.serviceRequest.findFirst({
        where: { id: source.requestId, ...openRequest },
        select: { seekerUserId: true, publicCode: true },
      });
      if (!request) return null;
      return {
        participants: [
          {
            userId: request.seekerUserId,
            vars: { event, requestId: request.publicCode, audience: 'customer' },
          },
        ],
        admin: { event, requestId: request.publicCode, audience: 'admin' },
      };
    }
    case 'bidReceived': {
      const bid = await tx.bid.findFirst({
        where: {
          id: source.bidId,
          ...pendingOffer,
          request: openRequest,
        },
        select: { publicCode: true, request: { select: { seekerUserId: true, publicCode: true } } },
      });
      if (!bid) return null;
      const vars = { ...source, bidId: bid.publicCode, requestId: bid.request.publicCode };
      return {
        participants: [
          { userId: bid.request.seekerUserId, vars: { ...vars, audience: 'customer' } },
        ],
        admin: { ...vars, audience: 'admin' },
      };
    }
    case 'bidAccepted': {
      const booking = await tx.booking.findFirst({
        where: {
          id: source.bookingId,
          ...acceptedBooking,
          request: { deletedAt: null },
        },
        select: {
          seekerUserId: true,
          publicCode: true,
          request: { select: { publicCode: true } },
          provider: { select: { userId: true } },
        },
      });
      if (!booking) return null;
      const vars = {
        ...source,
        bookingId: booking.publicCode,
        requestId: booking.request.publicCode,
      };
      const participants: Participant[] = [
        { userId: booking.seekerUserId, vars: { ...vars, audience: 'customer' } },
      ];
      if (booking.provider.userId && booking.provider.userId !== booking.seekerUserId)
        participants.push({
          userId: booking.provider.userId,
          vars: { ...vars, audience: 'provider' },
        });
      return { participants, admin: { ...vars, audience: 'admin' } };
    }
  }
}

@Injectable()
export class MarketplaceNotificationHandler implements OutboxHandler {
  readonly name = 'marketplace.delivery.v1';
  readonly eventTypes = [MARKETPLACE_EVENT, OutboxEventType.REQUEST_AVAILABLE, ADMIN_PAGE];

  constructor(@Inject(MAIL_PORT) private readonly mail: MailPort) {}

  async handle(event: OutboxEvent, tx: PrismaTx): Promise<OutboxHandlerResult | void> {
    const origin = sourceOf(event);
    if (!origin || origin.expiresAt <= Date.now()) return;
    const { source, after, expiresAt } = origin;
    const audience = await resolveAudience(tx, source);
    if (!audience) return;
    const key =
      source.event === 'registered'
        ? `registered:${source.registeredAs}:${source.userId}`
        : `${source.event}:${event.aggregateId}`;
    const stats = { emailIntents: 0, whatsappIntents: 0 };

    // The durable dispatcher processes these independently after commit. No
    // external I/O or unbounded afterCommit callbacks in the outbox worker.
    const enqueue = async (user: Recipient, vars: MarketplaceVars) => {
      for (const channel of ['email', 'whatsapp'] as const) {
        const to =
          channel === 'email'
            ? user.emailVerifiedAt && user.email
            : user.phoneVerifiedAt && user.phoneNumber;
        if (!to) continue;
        await this.mail.enqueue(
          {
            userId: user.id,
            template: 'marketplace.activity',
            locale: channel === 'email' ? mailLocale(user.mailPreference?.locale) : undefined,
            vars,
            channel,
            to,
            messageKey: `marketplace:v1:${key}:${user.id}:${channel}`,
            expiresAt: new Date(expiresAt),
          },
          tx,
        );
        stats[channel === 'email' ? 'emailIntents' : 'whatsappIntents']++;
      }
    };
    if (!after) {
      for (const { userId, vars } of audience.participants) {
        const user = await tx.user.findFirst({
          where: { id: userId, ...marketplaceRecipient(vars) },
          select: contacts,
        });
        if (user) await enqueue(user, vars);
        else if (source.event === 'registered') return;
      }
    }

    // A participant who also administers the platform gets the personal
    // version only. Keyset paging bounds work inside one outbox transaction.
    const admins = await tx.user.findMany({
      where: {
        ...marketplaceRecipient(audience.admin),
        id: { notIn: audience.participants.map((p) => p.userId), ...(after ? { gt: after } : {}) },
      },
      orderBy: { id: 'asc' },
      take: PAGE_SIZE + 1,
      select: contacts,
    });
    for (const user of admins.slice(0, PAGE_SIZE)) await enqueue(user, audience.admin);
    if (admins.length > PAGE_SIZE) {
      const cursor = admins[PAGE_SIZE - 1].id;
      await tx.outboxEvent.createMany({
        data: {
          eventType: ADMIN_PAGE,
          aggregateType: event.aggregateType,
          aggregateId: event.aggregateId,
          payload: { source, expiresAt, after: cursor },
          dedupeKey: `${ADMIN_PAGE}:${key}:${cursor}`,
        },
        skipDuplicates: true,
      });
    }
    return { stats };
  }
}
