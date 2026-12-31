import { randomUUID } from 'node:crypto';
import type { PrismaTx } from '@homeservicemarketplace/database';
import type { AppConfigService } from '../../src/config/app-config.service';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import type { TransactionRunner } from '../../src/infrastructure/prisma/transaction.runner';
import type { RequestMediaService } from '../../src/modules/media/request-media.service';
import { OutboxRepository } from '../../src/infrastructure/outbox/outbox.repository';
import { AddressRepository } from '../../src/infrastructure/persistence/addresses/address.repository';
import { BidRepository } from '../../src/infrastructure/persistence/bids/bid.repository';
import { ProviderProfileRepository } from '../../src/infrastructure/persistence/bids/provider-profile.repository';
import { NotificationRepository } from '../../src/infrastructure/persistence/notifications/notification.repository';
import { ServiceRequestRepository } from '../../src/infrastructure/persistence/requests/service-request.repository';
import { ServiceRequestEventRepository } from '../../src/infrastructure/persistence/requests/service-request-event.repository';
import { ServiceCategoryRepository } from '../../src/infrastructure/persistence/services/service-category.repository';
import { readAnnualPlan } from '../../src/modules/annual-plans/annual-plan-resolver';
import { ProviderCapabilityService } from '../../src/modules/provider/capability/provider-capability.service';
import { AvailableRequestsService } from '../../src/modules/provider/available-requests/available-requests.service';
import { PublicProfileConsentService } from '../../src/modules/requests/public-profile-consent.service';
import { CertifiedDirectoryService } from '../../src/modules/requests/certified-directory.service';
import { RequestsService } from '../../src/modules/requests/requests.service';
import {
  RequestAvailableAudience,
  RequestAvailableDispatchHandler,
} from '../../src/modules/requests/outbox/request-available.handler';
import { fixturePrefix } from '../support/db-isolation';

const run = process.env.RUN_DB_INTEGRATION === '1' ? it : it.skip;

// Exercise all access checks against the same transaction. The brief, test
// users, temporary catalog changes and outbox rows never become visible to
// other workers, even when an assertion fails.
run(
  'a private invitation reaches only its intended professional, even on replay, decline and reopen',
  async () => {
    const { prisma } = await import('@homeservicemarketplace/database');
    const rollback = new Error('test rollback');
    const prefix = fixturePrefix('direct-directory');
    const customer = prefix + 'customer';
    const first = prefix + 'one';
    const second = prefix + 'two';
    const categoryId = prefix + 'skill';
    const exercise = async (db: PrismaTx) => {
      const source = { client: db } as unknown as PrismaService;
      const tx = { run: <T>(fn: (trx: PrismaTx) => Promise<T>) => fn(db) } as TransactionRunner;
      const notifications = new NotificationRepository(source);
      const config = {
        get: (key: string) =>
          key === 'FRONTEND_URL'
            ? 'https://bamrak.com'
            : key === 'OUTBOX_FANOUT_BATCH_SIZE'
              ? 25
              : false,
      } as unknown as AppConfigService;
      const capability = new ProviderCapabilityService(source, config);
      const directory = new CertifiedDirectoryService(source, capability, tx, notifications);
      const repository = new ServiceRequestRepository(source);
      const providers = new ProviderProfileRepository(source);
      const categories = new ServiceCategoryRepository(source);
      const outbox = new OutboxRepository(source);
      const requests = new RequestsService(
        repository,
        new ServiceRequestEventRepository(source),
        new AddressRepository(source),
        categories,
        tx,
        outbox,
        {
          resolveClaimable: async () => [],
          claim: async () => undefined,
        } as unknown as RequestMediaService,
        undefined,
        directory,
      );
      const feed = new AvailableRequestsService(
        providers,
        repository,
        new BidRepository(source),
        categories,
        source,
      );
      await db.user.createMany({
        data: [customer, first, second].map((id) => ({
          id,
          firstName: 'Directory',
          lastName: 'Test',
          email: id + '@directory.invalid',
          status: 'ACTIVE' as const,
        })),
      });
      await db.serviceCategory.create({
        data: {
          id: categoryId,
          slug: categoryId,
          labelAr: 'سباكة',
          labelEn: 'Plumbing',
          icon: 'wrench',
          isLeaf: true,
          isActive: true,
        },
      });
      const city = await db.city.create({
        data: { cityKey: 'aleppo', labelEn: 'Aleppo', labelAr: 'حلب', countryCode: 'SY' },
      });
      async function addProvider(id: string) {
        return db.providerProfile.create({
          data: {
            userId: id,
            displayName: 'Test provider',
            initials: 'TP',
            status: 'ACTIVE',
            verificationState: 'VERIFIED',
            serviceAreaCountryCode: 'SY',
            serviceAreaCountry: 'Syria',
            serviceAreaCity: 'Aleppo',
            serviceAreaCityKey: 'aleppo',
            serviceAreaCityId: city.id,
            phoneNumber: '+963999999999',
            serviceCategories: { create: [{ serviceCategoryId: categoryId }] },
          },
        });
      }
      const a = await addProvider(first);
      const b = await addProvider(second);
      const body = {
        targetProviderHandle: a.directoryHandle,
        categoryId,
        scheduleType: 'ASAP' as const,
        description: 'Private invitation',
        manualAddress: { city: 'Aleppo', country: 'SY', line1: 'Private address' },
        idempotencyKey: randomUUID(),
      };
      await expect(requests.create(customer, body)).rejects.toMatchObject({ status: 404 });
      // A local grant can supply the tier without creating a financial period.
      // An older, still dated grant must not survive the next decision.
      const simulated = {
        providerProfileId: a.id,
        changedByAdminId: second,
        reason: 'Local directory test',
      };
      const start = new Date(Date.now() - 1000);
      await db.annualPlanSimulation.create({
        data: {
          ...simulated,
          version: 1,
          action: 'GRANT',
          planCode: 'pro_plus',
          startsAt: start,
          endsAt: new Date(start.getTime() + 86400000),
        },
      });
      // Other eligible providers can occupy a whole page. Inspect the same
      // provider across grant, revocation and the subsequent plan change.
      async function listedProvider(locale?: 'ar' | 'en') {
        const visited = new Set<string>();
        let cursor: string | undefined;
        do {
          const page = await directory.list(customer, {
            group: 'craftsmen',
            city: 'Aleppo',
            locale,
            cursor,
          });
          const entry = page.items.find((item) => item.handle === a.directoryHandle);
          if (entry) return entry;
          cursor = page.nextCursor ?? undefined;
          if (cursor) {
            expect(visited.has(cursor)).toBe(false);
            visited.add(cursor);
          }
        } while (cursor);
        return undefined;
      }
      expect(await listedProvider()).toBeDefined();
      await db.annualPlanSimulation.create({
        data: { ...simulated, version: 2, action: 'REVERT' },
      });
      expect(await listedProvider()).toBeUndefined();
      const basic = await readAnnualPlan(db, 'basic');
      // Admin-controlled capabilities can be changed independently of the tier name.
      await db.annualPlan.update({
        where: { code: 'basic' },
        data: {
          value: {
            ...basic,
            directoryTier: 'certified_craftsman_plus',
            directBookingEnabled: true,
            qrCardEnabled: true,
          },
        },
      });
      const item = await listedProvider('ar');
      expect(item).toMatchObject({
        availability: 'available',
        specialties: [{ id: categoryId, label: 'سباكة' }],
      });
      const profile = await directory.profile(customer, a.directoryHandle, 'ar');
      expect(JSON.stringify(profile)).not.toContain(a.id);
      expect(JSON.stringify(profile)).not.toContain(a.phoneNumber);
      expect(await directory.card(first)).toEqual({ handle: a.directoryHandle });
      // A QR and a directory subscription alone do not enable search.
      const publication = new PublicProfileConsentService(directory, tx, source, config);
      const publicUrl = 'https://bamrak.com/professionals/' + a.directoryHandle;
      expect(await publication.status(first)).toMatchObject({
        eligible: true,
        granted: false,
        revision: 0,
        url: null,
      });
      await expect(publication.page(a.directoryHandle)).rejects.toMatchObject({ status: 404 });
      expect(await publication.sitemap()).not.toContain(publicUrl);
      await publication.grant(first, 0);
      expect(await publication.status(first)).toMatchObject({
        granted: true,
        revision: 1,
        url: publicUrl,
      });
      expect(await publication.sitemap()).toContain(publicUrl);
      expect(await publication.page(a.directoryHandle)).toEqual({
        handle: a.directoryHandle,
        name: a.displayName,
        city: 'حلب',
        services: ['سباكة'],
        rating: 0,
        reviews: 0,
        jobs: 0,
      });
      await publication.revoke(second);
      expect(await publication.sitemap()).toContain(publicUrl);
      await db.providerProfile.update({
        where: { id: a.id },
        data: { verificationState: 'UNVERIFIED' },
      });
      await expect(publication.page(a.directoryHandle)).rejects.toMatchObject({ status: 404 });
      expect(await publication.sitemap()).not.toContain(publicUrl);
      await publication.revoke(first);
      await db.providerProfile.update({
        where: { id: a.id },
        data: { verificationState: 'VERIFIED' },
      });
      await expect(publication.grant(first, 1)).rejects.toMatchObject({ status: 409 });
      expect(await publication.status(first)).toMatchObject({
        granted: false,
        revision: 2,
        url: null,
      });
      await expect(publication.page(a.directoryHandle)).rejects.toMatchObject({ status: 404 });
      expect(await publication.sitemap()).not.toContain(publicUrl);
      await publication.grant(first, 2);
      expect(await publication.sitemap()).toContain(publicUrl);
      await publication.revoke(first);
      expect(await directory.card(first)).toEqual({ handle: a.directoryHandle });
      await expect(requests.create(first, body)).rejects.toMatchObject({ status: 404 });
      await expect(
        requests.create(customer, { ...body, mediaAssetIds: ['public-asset'] }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        requests.create(customer, {
          ...body,
          manualAddress: { ...body.manualAddress, city: 'Damascus' },
        }),
      ).rejects.toMatchObject({ status: 400 });
      await db.city.update({ where: { id: city.id }, data: { isActive: false } });
      await expect(requests.create(customer, body)).rejects.toMatchObject({ status: 404 });
      await db.city.update({ where: { id: city.id }, data: { isActive: true } });
      const request = await requests.create(customer, body);
      expect(request.isDirectBooking).toBe(true);
      expect((await requests.create(customer, body)).id).toBe(request.id);
      await expect(
        requests.create(customer, { ...body, targetProviderHandle: b.directoryHandle }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        requests.create(customer, { ...body, targetProviderHandle: undefined }),
      ).rejects.toMatchObject({ status: 409 });
      const invitation = await db.outboxEvent.findFirstOrThrow({
        where: { aggregateId: request.id },
      });
      const dispatch = new RequestAvailableDispatchHandler(
        new RequestAvailableAudience(providers, capability),
        outbox,
        config,
        repository,
      );
      await dispatch.handle(invitation, db);
      const batch = await db.outboxEvent.findFirstOrThrow({
        where: { aggregateId: request.id, NOT: { id: invitation.id } },
      });
      expect(batch.payload).toMatchObject({ recipientUserIds: [first] });
      expect(await feed.detail(first, request.id)).toMatchObject({ isDirectBooking: true });
      await expect(feed.detail(second, request.id)).rejects.toMatchObject({ status: 404 });
      expect((await feed.list(second, {})).items.some((r) => r.id === request.id)).toBe(false);
      await expect(directory.decline(second, request.id)).rejects.toMatchObject({ status: 404 });
      await directory.decline(first, request.id);
      expect((await requests.detail(customer, request.id)).status).toBe('CANCELLED');
      await requests.reopen(customer, request.id);
      await expect(feed.detail(second, request.id)).rejects.toMatchObject({ status: 404 });
      expect((await feed.detail(first, request.id)).isDirectBooking).toBe(true);
      await db.providerProfile.update({ where: { id: a.id }, data: { status: 'SUSPENDED' } });
      await expect(directory.profile(customer, a.directoryHandle, 'ar')).rejects.toMatchObject({
        status: 404,
      });

      // Reuse the transaction-local catalog to isolate enrollment from payment.
      // The buyer's city still has to match the request's actual country.
      const riyadh = await db.city.create({
        data: { cityKey: 'riyadh', labelEn: 'Riyadh', labelAr: 'الرياض', countryCode: 'SA' },
      });
      await db.providerProfile.update({
        where: { id: b.id },
        data: {
          serviceAreaCountryCode: 'SA',
          serviceAreaCountry: 'Saudi Arabia',
          serviceAreaCity: riyadh.labelEn,
          serviceAreaCityKey: riyadh.cityKey,
          serviceAreaCityId: riyadh.id,
        },
      });
      expect(await directory.card(second)).toEqual({ handle: null });
      await db.providerProfile.update({ where: { id: b.id }, data: { annualEnrolled: true } });
      expect(await directory.card(second)).toEqual({ handle: b.directoryHandle });
      const direct = {
        ...body,
        idempotencyKey: randomUUID(),
        targetProviderHandle: b.directoryHandle,
      };
      await expect(requests.create(customer, direct)).rejects.toMatchObject({ status: 400 });
      const saudi = await requests.create(customer, {
        ...direct,
        manualAddress: { ...body.manualAddress, city: 'Riyadh', country: 'SA' },
      });
      expect((await feed.detail(second, saudi.id)).isDirectBooking).toBe(true);
      const audience = new RequestAvailableAudience(providers, capability);
      const location = { cityKey: 'riyadh', countryCode: 'SA', lat: null, lng: null };
      const candidates = await audience.candidates(
        { categoryId, location, excludeSeekerUserId: customer, targetProviderId: b.id, take: 10 },
        db,
      );
      const live = await db.serviceRequest.findUniqueOrThrow({ where: { id: saudi.id } });
      expect(await audience.decide(candidates, location, customer, db, live)).toMatchObject([
        { id: b.id, annualEnrolled: true },
      ]);
      throw rollback;
    };
    try {
      await prisma.$transaction(exercise, { timeout: 30000 });
    } catch (error) {
      if (error !== rollback) throw error;
    }
  },
  60000,
);
