import { Injectable } from '@nestjs/common';
import type { PublicServiceActivity } from '@homeservicemarketplace/contracts';
import { Prisma } from '@homeservicemarketplace/database';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

const PERIOD_MS = 24 * 60 * 60_000;
const SNAPSHOT_MS = 5 * 60_000;
const MIN_PARTICIPANTS = 5;

// Never include direct/private jobs, deleted records or another market.
const publicRequest = Prisma.sql`
  r."countryCode" = 'SY' AND r."targetProviderId" IS NULL
  AND r."deletedAt" IS NULL AND r."status" <> 'CANCELLED'
`;

type ActivityTotals = {
  requests: number;
  requesters: number;
  offers: number;
  offerProviders: number;
  offerRecipients: number;
  completed: number;
  jobCustomers: number;
  jobProviders: number;
};

// A prolific individual must not make a small cohort visible. Round down
// even when the cohort qualifies, so a single new event is not a public tick.
function lowerBound(count: number, ...participants: number[]) {
  if (
    !Number.isSafeInteger(count) ||
    count < MIN_PARTICIPANTS ||
    !participants.every((n) => Number.isSafeInteger(n) && n >= MIN_PARTICIPANTS)
  )
    return null;
  return count - (count % MIN_PARTICIPANTS);
}

@Injectable()
export class PublicActivityService {
  private snapshot?: { expires: number; result: Promise<PublicServiceActivity> };

  constructor(private readonly prisma: PrismaService) {}

  summary(): Promise<PublicServiceActivity> {
    const now = Date.now();
    if (this.snapshot && now < this.snapshot.expires) return this.snapshot.result;
    // Align replicas to the same closed time window. Concurrent requests
    // share one database read, including for a quiet market.
    const end = now - (now % SNAPSHOT_MS);
    const result = this.read(new Date(end - PERIOD_MS), new Date(end));
    this.snapshot = { expires: end + SNAPSHOT_MS, result };
    void result.catch(() => {
      if (this.snapshot?.result === result)
        this.snapshot.expires = Math.min(this.snapshot.expires, Date.now() + 15_000);
    });
    return result;
  }

  private async read(from: Date, until: Date): Promise<PublicServiceActivity> {
    // Prisma binds Date as timestamptz. The event columns store UTC without
    // a timezone, so convert the parameters, leaving indexed columns bare.
    const startUtc = Prisma.sql`(${from}::timestamptz AT TIME ZONE 'UTC')`;
    const endUtc = Prisma.sql`(${until}::timestamptz AT TIME ZONE 'UTC')`;
    // One snapshot, indexed by request creation, bid submission and completion
    // event respectively. Only aggregate integers leave PostgreSQL.
    const [row] = await this.prisma.client.$queryRaw<ActivityTotals[]>(Prisma.sql`
      SELECT * FROM (
        SELECT count(*)::int AS requests,
               count(DISTINCT r."seekerUserId")::int AS requesters
        FROM "ServiceRequest" r
        WHERE ${publicRequest} AND r."createdAt" >= ${startUtc} AND r."createdAt" < ${endUtc}
      ) requests_24h
      CROSS JOIN (
        SELECT count(*)::int AS offers,
               count(DISTINCT bid."providerId")::int AS "offerProviders",
               count(DISTINCT r."seekerUserId")::int AS "offerRecipients"
        FROM "Bid" bid JOIN "ServiceRequest" r ON r.id = bid."requestId"
        WHERE ${publicRequest} AND bid."deletedAt" IS NULL AND bid.status <> 'WITHDRAWN'
          AND bid."submittedAt" >= ${startUtc} AND bid."submittedAt" < ${endUtc}
      ) offers_24h
      CROSS JOIN (
        SELECT count(DISTINCT b.id)::int AS completed,
               count(DISTINCT b."seekerUserId")::int AS "jobCustomers",
               count(DISTINCT b."providerId")::int AS "jobProviders"
        FROM "BookingEvent" e
        JOIN "Booking" b ON b.id = e."bookingId"
        JOIN "ServiceRequest" r ON r.id = b."requestId"
        WHERE ${publicRequest} AND b."deletedAt" IS NULL AND b.status = 'COMPLETED'
          AND e.type = 'BOOKING_STATUS_CHANGED' AND e.metadata->>'to' = 'COMPLETED'
          AND e."createdAt" >= ${startUtc} AND e."createdAt" < ${endUtc}
          AND NOT EXISTS (
            SELECT 1 FROM "BookingEvent" older
            WHERE older."bookingId" = b.id AND older."createdAt" < ${startUtc}
              AND older.type = 'BOOKING_STATUS_CHANGED' AND older.metadata->>'to' = 'COMPLETED'
          )
      ) completed_24h
    `);
    return {
      asOf: until.toISOString(),
      requests: lowerBound(row.requests, row.requesters),
      offers: lowerBound(row.offers, row.offerProviders, row.offerRecipients),
      completed: lowerBound(row.completed, row.jobCustomers, row.jobProviders),
    };
  }
}
