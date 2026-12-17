import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { RealtimeDomain } from '@homeservicemarketplace/contracts';
import { Prisma, type ServiceRequest } from '@homeservicemarketplace/database';

import { AppConfigService } from '../config/app-config.service';
import { PrismaService } from '../infrastructure/prisma/prisma.service';
import { requestCountry } from '../shared/geo/market-pricing';
import type { RequestAvailableAudience } from './requests/outbox/request-available.handler';
import { SecurityEventsBus } from '../shared/security-events/security-events.bus';
import { RealtimeEventsPublisher } from './realtime/realtime-events.publisher';

const PAGE_SIZE = 100;
type Recipient = string | null | undefined;
type RequestMatcher = Pick<RequestAvailableAudience, 'candidates' | 'decide'>;
type Scope = Pick<
  ServiceRequest,
  | 'categoryId'
  | 'targetProviderId'
  | 'createdAt'
  | 'scheduledAt'
  | 'locationLat'
  | 'locationLng'
  | 'locationCityKey'
  | 'countryCode'
  | 'addressSnapshot'
  | 'seekerUserId'
>;
type PreviousAudience = { scope: Scope; matcher: RequestMatcher; eventId?: string };

function locationOf(scope: Scope) {
  return {
    lat: scope.locationLat,
    lng: scope.locationLng,
    cityKey: scope.locationCityKey,
    countryCode: requestCountry(scope),
  };
}

/** A hint never grants access or exposes the object, the actor, or the decision.
 * The authorized REST read still determines each recipient's current view. */
export function invalidateUsers(
  publisher: RealtimeEventsPublisher,
  domain: RealtimeDomain,
  recipients: Iterable<Recipient>,
): void {
  for (const id of new Set(recipients)) {
    if (id) publisher.publishFor(id, 'resource.changed', { domain });
  }
}

@Injectable()
export class ResourceChangeService implements OnModuleInit {
  private readonly log = new Logger(ResourceChangeService.name);

  constructor(
    private readonly realtime: RealtimeEventsPublisher,
    private readonly prisma: PrismaService,
    private readonly security: SecurityEventsBus,
    private readonly config: AppConfigService,
  ) {}

  onModuleInit() {
    this.security.onProviderStatusChanged(({ userId }) => {
      if (userId) this.accessChanged(userId);
    });
    this.security.onAllSessionsRevoked(({ userId, reason }) => {
      if (reason === 'roles-changed' || reason === 'account-suspended') this.accessChanged(userId);
    });
  }

  notify(domain: RealtimeDomain, ...userIds: Recipient[]) {
    invalidateUsers(this.realtime, domain, userIds);
  }

  /** Also update the other participant's ability to send a message or call.
   * Their socket remains authorized for their own account when a peer loses access. */
  accessChanged(userId: string) {
    this.notify('capabilities', userId);
    this.notifyAudience(Prisma.sql`
      SELECT peer."userId"
      FROM "ConversationParticipant" self
      JOIN "ConversationParticipant" peer ON peer."conversationId" = self."conversationId"
      JOIN "Conversation" c ON c.id = self."conversationId"
      LEFT JOIN "Booking" b ON b.id = c."bookingId"
      LEFT JOIN "ServiceRequest" r ON r.id = c."requestId"
      WHERE self."userId" = ${userId} AND peer."userId" <> ${userId} AND c."deletedAt" IS NULL
        AND ((b."deletedAt" IS NULL AND b.status IN ('IN_PROGRESS', 'SCHEDULED'))
          OR (c."bookingId" IS NULL AND r."deletedAt" IS NULL AND r.status = 'OPEN_FOR_BIDS'))
      UNION
      SELECT b."seekerUserId" FROM "Booking" b JOIN "ProviderProfile" p ON p.id = b."providerId"
      WHERE p."userId" = ${userId} AND b."deletedAt" IS NULL AND b.status IN ('IN_PROGRESS','SCHEDULED')
      UNION
      SELECT r."seekerUserId" FROM "Bid" b JOIN "ProviderProfile" p ON p.id = b."providerId"
      JOIN "ServiceRequest" r ON r.id = b."requestId"
      WHERE p."userId" = ${userId} AND b."deletedAt" IS NULL AND b.status = 'PENDING'
        AND r."deletedAt" IS NULL AND r.status = 'OPEN_FOR_BIDS'
    `);
  }

  /** Existing bidders, inquiries and the original marketplace audience can
   * lose sight of a request on edit, cancellation or acceptance. Recomputing
   * just the NEW audience would miss precisely those clients. */
  requestChanged(
    requestId: string,
    alreadyNotified: Recipient[] = [],
    rematch?: RequestMatcher,
    previous?: PreviousAudience,
  ) {
    const linked = Prisma.sql`
      SELECT p."userId" FROM "Bid" b JOIN "ProviderProfile" p ON p.id = b."providerId"
      WHERE b."requestId" = ${requestId} AND b."deletedAt" IS NULL
      UNION
      SELECT cp."userId" FROM "ConversationParticipant" cp JOIN "Conversation" c ON c.id = cp."conversationId"
      WHERE c."requestId" = ${requestId} AND c."deletedAt" IS NULL AND cp.role = 'PROVIDER'
      UNION
      SELECT n."userId" FROM "Notification" n
      WHERE n."resourceType" = 'REQUEST' AND n."resourceId" = ${requestId} AND n."deletedAt" IS NULL
    `;
    this.notifyAudience(linked, alreadyNotified);
    if ((rematch || previous) && this.config.get('REALTIME_SOCKET_IO')) {
      void this.notifyNewMatches(requestId, linked, rematch, previous).catch(() =>
        this.log.warn({ msg: 'realtime.hint.rematch_unavailable' }),
      );
    }
  }

  // An edit may make work visible to providers outside the initial audience.
  // Refresh only the currently eligible feed. Never enqueue another alert.
  private async notifyNewMatches(
    requestId: string,
    linked: Prisma.Sql,
    matcher?: RequestMatcher,
    previous?: PreviousAudience,
  ) {
    const db = this.prisma.client;
    const live =
      matcher &&
      (await db.serviceRequest.findFirst({
        where: { id: requestId, status: 'OPEN_FOR_BIDS', targetProviderId: null, deletedAt: null },
        select: {
          categoryId: true,
          seekerUserId: true,
          targetProviderId: true,
          createdAt: true,
          scheduledAt: true,
          locationLat: true,
          locationLng: true,
          locationCityKey: true,
          countryCode: true,
          addressSnapshot: true,
        },
      }));
    if (matcher && live?.categoryId) await this.matchPages(live, linked, matcher);
    if (!previous || previous.scope.targetProviderId || !previous.scope.categoryId) return;
    // The creation notification covers the original audience. Only a prior
    // scope edit can have brought unlinked viewers into another active feed.
    const edited = await db.serviceRequestEvent.findFirst({
      where: {
        requestId,
        type: 'REQUEST_UPDATED',
        ...(previous.eventId ? { id: { not: previous.eventId } } : {}),
        metadata: { path: ['marketplaceScopeChanged'], equals: true },
      },
      select: { id: true },
    });
    if (edited) await this.matchPages(previous.scope, linked, previous.matcher, live);
  }

  private async matchPages(
    live: Scope,
    linked: Prisma.Sql,
    matcher: RequestMatcher,
    exclude?: Scope | null,
  ) {
    const db = this.prisma.client;
    const { categoryId, seekerUserId } = live;
    if (!categoryId || live.targetProviderId) return;
    const location = locationOf(live);
    let cursorId: string | undefined;
    for (;;) {
      const page = await matcher.candidates(
        { categoryId, location, excludeSeekerUserId: seekerUserId, take: PAGE_SIZE, cursorId },
        db,
      );
      if (!page.length) return;
      const eligible = await matcher.decide(page, location, seekerUserId, db, live, false);
      const ids = eligible.flatMap(({ userId }) =>
        userId && userId !== seekerUserId ? [userId] : [],
      );
      if (ids.length) {
        // Deduplicate per page without retaining the whole marketplace in memory.
        const existing: { userId: string }[] = await db.$queryRaw`
          SELECT "userId" FROM (${linked}) AS audience WHERE "userId" IN (${Prisma.join(ids)})
        `;
        const sent = new Set(existing.map(({ userId }) => userId));
        // On repeated moves a provider may cover both areas. Intersect
        // only this page with the new scope, keeping memory bounded.
        if (exclude?.categoryId) {
          const next = locationOf(exclude);
          const overlap = await matcher.candidates(
            {
              categoryId: exclude.categoryId,
              location: next,
              excludeSeekerUserId: seekerUserId,
              take: ids.length,
              onlyUserIds: ids,
            },
            db,
          );
          if (overlap.length) {
            for (const candidate of await matcher.decide(
              overlap,
              next,
              seekerUserId,
              db,
              exclude,
              false,
            )) {
              if (candidate.userId) sent.add(candidate.userId);
            }
          }
        }
        invalidateUsers(
          this.realtime,
          'jobs',
          ids.filter((id) => !sent.has(id)),
        );
      }
      if (page.length < PAGE_SIZE) return;
      cursorId = page[page.length - 1].id;
    }
  }

  // Bounded post-commit fan-out. A projection outage must never turn a
  // committed write into an error response, or log identifiers/SQL.
  private notifyAudience(audience: Prisma.Sql, skip: Recipient[] = []) {
    if (!this.config.get('REALTIME_SOCKET_IO')) return;
    void this.publishPages(audience, new Set(skip)).catch(() =>
      this.log.warn({ msg: 'realtime.hint.audience_unavailable' }),
    );
  }

  private async publishPages(audience: Prisma.Sql, skip: Set<Recipient>) {
    let cursor = '';
    for (;;) {
      const rows: { userId: string }[] = await this.prisma.client.$queryRaw`
        SELECT "userId" FROM (${audience}) AS audience
        WHERE "userId" > ${cursor} ORDER BY "userId" LIMIT ${PAGE_SIZE}
      `;
      for (const { userId } of rows) {
        if (!skip.has(userId)) this.notify('jobs', userId);
      }
      if (rows.length < PAGE_SIZE) return;
      cursor = rows[rows.length - 1].userId;
    }
  }
}
