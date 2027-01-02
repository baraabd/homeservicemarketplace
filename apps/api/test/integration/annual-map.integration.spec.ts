import type { AppConfigService } from '../../src/config/app-config.service';
import type { PrismaTx } from '@homeservicemarketplace/database';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import type { TransactionRunner } from '../../src/infrastructure/prisma/transaction.runner';
import type { NotificationsService } from '../../src/modules/notifications/notifications.service';
import type { ProviderCapabilityService } from '../../src/modules/provider/capability/provider-capability.service';
import { fixturePrefix } from '../support/db-isolation';

const enabled = process.env.RUN_DB_INTEGRATION === '1';

(enabled ? describe : describe.skip)('annual marketplace (PostgreSQL)', () => {
  it('aligns both feeds, detail, bids, direct ownership, capacity and delayed delivery', async () => {
    const { prisma } = await import('@homeservicemarketplace/database');
    const { ProviderProfileRepository } =
      await import('../../src/infrastructure/persistence/bids/provider-profile.repository');
    const { ServiceRequestRepository } =
      await import('../../src/infrastructure/persistence/requests/service-request.repository');
    const { ServiceRequestEventRepository } =
      await import('../../src/infrastructure/persistence/requests/service-request-event.repository');
    const { BidRepository } =
      await import('../../src/infrastructure/persistence/bids/bid.repository');
    const { ServiceCategoryRepository } =
      await import('../../src/infrastructure/persistence/services/service-category.repository');
    const { AvailableRequestsService } =
      await import('../../src/modules/provider/available-requests/available-requests.service');
    const { ProviderJobsService } =
      await import('../../src/modules/provider/feed/provider-jobs.service');
    const { ProviderCapabilityService: Capabilities } =
      await import('../../src/modules/provider/capability/provider-capability.service');
    const { ProviderBidsService } =
      await import('../../src/modules/provider/bids/provider-bids.service');
    const { RequestAvailableAudience } =
      await import('../../src/modules/requests/outbox/request-available.handler');
    const { readAnnualPlan } = await import('../../src/modules/annual-plans/annual-plan-resolver');
    const P = fixturePrefix('annual-map');
    const rollback = new Error('transaction rollback for isolated fixtures');
    await expect(
      prisma.$transaction(
        async (tx) => {
          const seeker = P + 'seeker',
            provider = P + 'provider',
            user = P + 'user',
            other = P + 'other';
          const primary = P + 'z',
            secondary = P + 'a';
          const old = new Date(Date.now() - 3_600_000);
          const current = new Date();
          await tx.user.createMany({
            data: [seeker, user].map((id) => ({
              id,
              email: `${id}@example.test`,
              firstName: 'Test',
              lastName: 'Provider',
              status: 'ACTIVE' as const,
            })),
          });
          await tx.serviceCategory.createMany({
            data: [primary, secondary].map((id) => ({
              id,
              slug: id,
              labelEn: id,
              labelAr: id,
              icon: 'wrench',
            })),
          });
          await tx.providerProfile.create({
            data: {
              id: provider,
              userId: user,
              displayName: 'Test',
              initials: 'T',
              status: 'ACTIVE',
              serviceAreaCountryCode: 'SY',
              serviceAreaCity: 'Aleppo',
              serviceAreaCityKey: 'aleppo',
              serviceAreaLat: 36.2,
              serviceAreaLng: 37.16,
              serviceAreaRadiusKm: 30,
              primaryServiceCategoryId: primary,
              serviceCategories: {
                create: [primary, secondary].map((serviceCategoryId) => ({ serviceCategoryId })),
              },
            },
          });
          await tx.providerProfile.create({
            data: { id: other, displayName: 'Other', initials: 'O' },
          });
          const fixtures = [
            { id: 'eligible' },
            { id: 'delayed', createdAt: current },
            { id: 'too-far', locationLat: 36.24 },
            { id: 'secondary', categoryId: secondary },
            { id: 'private', targetProviderId: provider, createdAt: current },
            { id: 'foreign', targetProviderId: other },
            {
              id: 'scheduled',
              scheduledAt: new Date(Date.now() + 3600000),
              scheduleType: 'LATER' as const,
            },
          ];
          await tx.serviceRequest.createMany({
            data: fixtures.map((fields) => ({
              seekerUserId: seeker,
              categoryId: primary,
              createdAt: old,
              countryCode: 'SY',
              currency: 'SYP',
              locationLat: 36.201,
              locationLng: 37.16,
              locationCityKey: 'aleppo',
              scheduleType: 'ASAP' as const,
              addressSnapshot: { city: 'Aleppo', country: 'SY' },
              ...fields,
              id: P + fields.id,
            })),
          });
          const db = { client: tx } as unknown as PrismaService;
          const providers = new ProviderProfileRepository(db),
            requests = new ServiceRequestRepository(db),
            bids = new BidRepository(db),
            categories = new ServiceCategoryRepository(db);
          const feed = new AvailableRequestsService(providers, requests, bids, categories, db);
          const legacy = new ProviderJobsService(providers, requests, bids, categories, db);
          const submit = new ProviderBidsService(
            providers,
            bids,
            requests,
            new ServiceRequestEventRepository(db),
            { createForUser: jest.fn() } as unknown as NotificationsService,
            { run: <T>(fn: (client: PrismaTx) => Promise<T>) => fn(tx) } as TransactionRunner,
            new Capabilities(db, { get: () => false } as unknown as AppConfigService),
          );
          const bidFor = (id: string) =>
            submit.submit(user, {
              requestId: P + id,
              amountDecimal: '250.00',
              currency: 'SYP',
              pricingType: 'FIXED',
            });
          const page = await feed.list(user, {});
          const expected = [P + 'eligible', P + 'scheduled'];
          expect(page.items.map((row) => row.id).sort()).toEqual(expected);
          expect(page.mapAccess).toMatchObject({
            mapDelayMinutes: 15,
            radiusKm: 3,
            canStart: true,
            canQueue: false,
            nextVisibleAt: new Date(current.getTime() + 900_000).toISOString(),
          });
          const scoped = await feed.list(user, {
            ids: ['eligible', 'too-far', 'secondary', 'private', 'foreign']
              .map((id) => P + id)
              .join(','),
          });
          expect(scoped.items.map((row) => row.id)).toEqual([P + 'eligible']);
          expect(scoped.mapAccess).toEqual(page.mapAccess);
          const waiting = await feed.list(user, { ids: P + 'delayed' });
          expect(waiting.items).toEqual([]);
          expect(waiting.mapAccess).toEqual(page.mapAccess);
          expect((await legacy.listAvailable(user, {})).items.map((row) => row.id).sort()).toEqual(
            expected,
          );
          // A legacy row can be in range and match the provider's specialty.
          // The live feed, notification query and bid write must all exclude it.
          const currentId = P + 'eligible';
          const runtime = jest.replaceProperty(process, 'env', {
            ...process.env,
            NODE_ENV: 'production',
            APP_ENV: 'staging',
          });
          try {
            const changeCurrency = (currency: string | null) =>
              tx.serviceRequest.update({ where: { id: currentId }, data: { currency } });
            await changeCurrency(null);
            expect((await feed.list(user, {})).items.map((row) => row.id)).toEqual([
              P + 'scheduled',
            ]);
            expect((await legacy.listAvailable(user, {})).items.map((row) => row.id)).toEqual([
              P + 'scheduled',
            ]);
            expect(await requests.findForFanout(currentId, tx)).toBeNull();
            await expect(feed.detail(user, currentId)).rejects.toMatchObject({ status: 404 });
            await expect(bidFor('eligible')).rejects.toMatchObject({ status: 404 });
            expect(await tx.bid.count({ where: { requestId: currentId } })).toBe(0);
            await changeCurrency('SYP');
            expect(await requests.findForFanout(currentId, tx)).not.toBeNull();
            await expect(feed.detail(user, currentId)).resolves.toMatchObject({
              currency: 'SYP',
              amountScale: 2,
            });
          } finally {
            runtime.restore();
          }
          expect((await feed.list(user, { category: secondary })).items).toEqual([]);
          for (const id of ['delayed', 'too-far', 'secondary', 'private', 'foreign']) {
            await expect(feed.detail(user, P + id)).rejects.toMatchObject({ status: 404 });
            await expect(bidFor(id)).rejects.toMatchObject({ status: 404 });
          }
          const audience = new RequestAvailableAudience(providers, {
            marketplaceCandidateWhere: () => ({ status: 'ACTIVE' }),
            holdersAmong: async (ids: string[]) => new Set(ids),
          } as unknown as ProviderCapabilityService);
          const location = { lat: 36.201, lng: 37.16, cityKey: 'aleppo', countryCode: 'SY' };
          const candidates = await audience.candidates(
            { categoryId: primary, location, excludeSeekerUserId: seeker, take: 10 },
            tx,
          );
          const delayed = await tx.serviceRequest.findUniqueOrThrow({
            where: { id: P + 'delayed' },
          });
          expect(await audience.decide(candidates, location, seeker, tx, delayed)).toEqual([]);
          const future = await audience.decide(candidates, location, seeker, tx, delayed, true);
          expect(future).toHaveLength(1);
          expect(future[0].deliverAt.toISOString()).toBe(page.mapAccess!.nextVisibleAt);

          // Change the real rules transaction-locally. No other session can
          // observe these overrides and the rollback also removes every fixture.
          const plan = await readAnnualPlan(tx, 'basic');
          await tx.annualPlan.update({
            where: { code: 'basic' },
            data: {
              value: {
                ...plan,
                directoryTier: 'certified_craftsman_plus',
                directBookingEnabled: true,
                priorityBidPlacement: true,
                maxScheduledJobs: 1,
                allowScheduledQueueWhenBusy: true,
              },
            },
          });
          expect((await feed.detail(user, P + 'private')).isDirectBooking).toBe(true);
          await expect(feed.detail(user, P + 'foreign')).rejects.toMatchObject({ status: 404 });
          const accepted = await bidFor('eligible');
          const saved = await tx.bid.findUniqueOrThrow({ where: { id: accepted.bid.id } });
          expect(saved.isPriorityRanked).toBe(true);
          await tx.booking.create({
            data: {
              requestId: saved.requestId,
              bidId: saved.id,
              providerId: provider,
              seekerUserId: seeker,
              priceAmount: saved.amount,
              currency: saved.currency,
              amountScale: saved.amountScale,
            },
          });
          const busy = await feed.list(user, {});
          expect(busy.mapAccess).toMatchObject({ canStart: false, canQueue: true, activeJobs: 1 });
          expect(busy.items.map((row) => row.id).sort()).toEqual([P + 'private', P + 'scheduled']);
          // Change capacity independently of the specialty count. Keep the approved
          // radius narrower than the plan to exercise both values in one response.
          await tx.annualPlan.update({
            where: { code: 'basic' },
            data: { value: { ...plan, maxConcurrentActiveJobs: 3, maxRadiusKm: 40 } },
          });
          const expanded = await feed.list(user, {});
          expect(expanded.mapAccess).toMatchObject({
            plan: { nameAr: plan.nameAr, nameEn: plan.nameEn, maxRadiusKm: 40 },
            radiusKm: 30,
            activeJobs: 1,
            maxConcurrentActiveJobs: 3,
            canStart: true,
            maxScheduledJobs: 0,
            canQueue: false,
          });
          expect(expanded.items.map((row) => row.id)).toContain(P + 'too-far');

          await tx.annualPlan.update({ where: { code: 'basic' }, data: { value: { ...plan } } });
          expect((await feed.list(user, {})).items).toEqual([]);
          await expect(bidFor('scheduled')).rejects.toMatchObject({ status: 404 });
          throw rollback;
        },
        { timeout: 20_000 },
      ),
    ).rejects.toBe(rollback);
  }, 30_000);
});
