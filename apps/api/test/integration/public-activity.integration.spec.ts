import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { PublicActivityService } from '../../src/modules/services/public-activity.service';
import { createIsolatedDatabase } from '../support/isolated-database';

const suite = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
jest.setTimeout(90_000);

suite('Public service activity (PostgreSQL)', () => {
  it('only counts eligible Syrian jobs, taking the first completion event and never duplicates', async () => {
    const isolated = await createIsolatedDatabase('public_activity');
    const db = isolated.prisma;
    const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000);
    const fresh = () => new PublicActivityService({ client: db } as PrismaService).summary();
    try {
      const ids = Array.from({ length: 10 }, (_, i) => i);
      await db.user.createMany({
        data: ids.map((i) => ({
          id: 'u' + i,
          firstName: 'Sample',
          lastName: String(i),
          email: 'u' + i + '@example.test',
        })),
      });
      await db.providerProfile.createMany({
        data: ids.map((i) => ({ id: 'p' + i, displayName: 'Provider ' + i, initials: 'P' })),
      });
      await db.serviceRequest.createMany({
        data: ids.map((i) => ({
          id: 'r' + i,
          seekerUserId: 'u' + i,
          countryCode: i === 6 ? 'SA' : 'SY',
          scheduleType: 'ASAP' as const,
          addressSnapshot: { line1: 'Private' },
          targetProviderId: i === 5 ? 'p5' : null,
          createdAt: ago(i === 7 ? 27 : 23.5),
          deletedAt: i === 8 ? ago(1) : null,
          status: i === 9 ? ('CANCELLED' as const) : ('COMPLETED' as const),
        })),
      });
      await db.bid.createMany({
        data: ids.map((i) => ({
          id: 'b' + i,
          requestId: 'r' + i,
          providerId: 'p' + i,
          amount: 500,
          currency: 'SYP',
          pricingType: 'FIXED' as const,
          submittedAt: ago(i === 7 ? 26 : 23.5),
        })),
      });
      await db.booking.createMany({
        data: ids.map((i) => ({
          id: 'j' + i,
          requestId: 'r' + i,
          bidId: 'b' + i,
          providerId: 'p' + i,
          seekerUserId: 'u' + i,
          status: 'COMPLETED' as const,
          priceAmount: 500,
          currency: 'SYP',
        })),
      });
      const completion = (i: number, hours: number) => ({
        bookingId: 'j' + i,
        type: 'BOOKING_STATUS_CHANGED' as const,
        metadata: { to: 'COMPLETED' },
        createdAt: ago(hours),
      });
      await db.bookingEvent.createMany({
        data: [...ids.flatMap((i) => [completion(i, 1), completion(i, 1)]), completion(7, 25)],
      });
      expect(await fresh()).toMatchObject({ requests: 5, offers: 5, completed: 5 });
      // Drop below the disclosure floor. Including any one of the ineligible
      // rows above would now return a misleading public total.
      await db.serviceRequest.update({ where: { id: 'r4' }, data: { deletedAt: new Date() } });
      expect(await fresh()).toMatchObject({ requests: null, offers: null, completed: null });
    } finally {
      await isolated.dispose();
    }
  });
});
