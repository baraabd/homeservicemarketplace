import { salesAllowedIn } from '../../config/commercial-market';
import { Injectable } from '@nestjs/common';
import { deferOverlappingRewards } from '../programs/paid-overlap';
import {
  benefit,
  paymentChannel,
  type StoreCatalog,
  type StorePlatform,
  type StoreProduct,
} from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { hasPaidMembership, outsideAnnualCatalog } from '../money/entitlements/paid-membership';
import { annualLedgerMode } from './annual-payment-mode';
import {
  lockAnnualProvider,
  readAnnualPlans,
  resolveAnnualMembership,
} from './annual-plan-resolver';
import { conflict } from './shamcash.policy';
import { annualProfile, paymentPeriods, pendingReviewProblem } from './shamcash.repository';
import { fetchTerm, storeConfig, storeUnavailable } from './store-policy';

async function externalCommitment(tx: PrismaTx, providerProfileId: string, now: Date) {
  const periods = await paymentPeriods(tx, providerProfileId, now);
  return Boolean(
    periods.current ||
    periods.next ||
    (await pendingReviewProblem(tx, providerProfileId)) ||
    (await hasPaidMembership(tx, providerProfileId, now)) ||
    (await tx.moneyPaymentIntent.findFirst({
      where: {
        ...outsideAnnualCatalog(providerProfileId),
        shamCashSubmission: { is: null },
        binding: { mode: annualLedgerMode() },
        OR: [
          { status: 'PROCESSING' },
          { status: { in: ['CREATED', 'AWAITING_PAYMENT'] }, expiresAt: { gt: now } },
          {
            status: { in: ['CREATED', 'AWAITING_PAYMENT'] },
            manualReview: { state: { in: ['IN_REVIEW', 'CONFIRMING'] } },
          },
        ],
      },
      select: { id: true },
    })),
  );
}

@Injectable()
export class StoreService {
  constructor(private readonly db: PrismaService) {}

  async catalog(userId: string, platform: StorePlatform, reserve?: string): Promise<StoreCatalog> {
    return this.db.client.$transaction(async (tx) => {
      const owner = await annualProfile(tx, userId, true);
      const config = storeConfig();
      const channel = config?.[platform];
      const now = new Date();
      const key = { providerProfileId: owner.id, mode: annualLedgerMode() };
      const where = { providerProfileId_mode: key };
      const { current, simulation } = await resolveAnnualMembership(tx, owner.id, now);
      const row = await tx.storeMembership.findUnique({ where });
      const membership =
        row?.expiresAt &&
        row.expiresAt > now &&
        (row.platform === 'mobile-ios' || row.platform === 'mobile-android')
          ? ({
              platform: row.platform,
              expiresAt: row.expiresAt.toISOString(),
              autoRenew: row.autoRenew,
            } as const)
          : null;
      const result: StoreCatalog = {
        countryCode: owner.countryCode,
        current: { code: current.code, nameAr: current.nameAr, nameEn: current.nameEn },
        membership,
        blocked: Boolean(
          simulation || current.code !== 'basic' || (row?.checkoutUntil && row.checkoutUntil > now),
        ),
        store: null,
      };

      const storefront = channel?.countries[owner.countryCode];
      const eligible =
        salesAllowedIn(owner.countryCode) &&
        channel &&
        storefront &&
        storefront !== 'SYR' &&
        config?.sales &&
        paymentChannel(benefit.pro, owner.countryCode, platform, true) !== 'none';
      // Pausing sales or moving country must not prevent restoration of a previous purchase.
      if (channel && (eligible || row)) {
        const id = row?.id ?? (await tx.storeMembership.create({ data: key })).id;
        result.blocked ||= await externalCommitment(tx, owner.id, now);
        const products: StoreProduct[] = [];
        if (eligible && !result.blocked) {
          const plans = await readAnnualPlans(tx);
          for (const { code, productId } of channel.products) {
            const plan = plans.find((p) => p.code === code && p.isActive);
            if (!plan) continue;
            const { nameAr, nameEn, maxConcurrentActiveJobs, maxSpecialties, maxRadiusKm } = plan;
            products.push({
              code,
              productId,
              nameAr,
              nameEn,
              annualPriceSyp: plan.annualPriceSyp,
              maxConcurrentActiveJobs,
              maxSpecialties,
              maxRadiusKm,
            });
          }
        }
        result.store = {
          appUserId: id,
          publicKey: channel.publicKey,
          storefront: storefront ?? '',
          products,
        };
      }
      if (reserve) {
        if (!result.store?.products.some((p) => p.productId === reserve))
          throw conflict('STORE_UNAVAILABLE');
        await tx.storeMembership.update({
          where,
          data: { checkoutUntil: new Date(now.getTime() + 15 * 60_000) },
        });
      }
      return result;
    });
  }

  async verify(userId: string) {
    const owner = await annualProfile(this.db.client, userId);
    const row = await this.db.client.storeMembership.findUnique({
      where: { providerProfileId_mode: { providerProfileId: owner.id, mode: annualLedgerMode() } },
      select: { id: true },
    });
    if (!row) throw conflict('STORE_UNAVAILABLE');
    await this.refresh(row.id);
    return { verified: true };
  }

  async refresh(id: string) {
    const config = storeConfig();
    if (!config) throw storeUnavailable();
    const row = await this.db.client.storeMembership.findFirst({
      where: { id, mode: config.mode, provider: { deletedAt: null } },
      select: { providerProfileId: true },
    });
    if (!row) return;
    // Never hold a database connection while waiting for the store.
    const { term, checkedAt } = await fetchTerm(id, config);
    await this.db.client.$transaction(async (tx) => {
      await lockAnnualProvider(tx, row.providerProfileId);
      const changed = await tx.storeMembership.updateMany({
        where: {
          id,
          mode: config.mode,
          OR: [{ checkedAt: null }, { checkedAt: { lt: checkedAt } }],
        },
        data: {
          checkedAt,
          ...(term
            ? { ...term, checkoutUntil: null }
            : {
                startsAt: null,
                expiresAt: null,
                planCode: null,
                productId: null,
                platform: null,
                autoRenew: false,
              }),
        },
      });
      if (changed.count && term) {
        await deferOverlappingRewards(tx, row.providerProfileId, checkedAt, term.expiresAt);
        await tx.providerProfile.updateMany({
          where: { id: row.providerProfileId, annualEnrolled: false },
          data: { annualEnrolled: true },
        });
      }
    });
  }
}
