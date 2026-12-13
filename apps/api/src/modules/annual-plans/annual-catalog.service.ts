import { AppConfigService } from '../../config/app-config.service';
import { annualPaymentMode } from './annual-payment-mode';
import { Injectable } from '@nestjs/common';
import type { AnnualCatalog, AnnualPlan, ShamCashConfig } from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { AppError } from '../../shared/errors/app-error';
import { hasCurrentAdminMembership } from '../iam/authorization/current-admin';
import { gatewayChange, planChange } from './annual-plan-policy';
import {
  getShamCashConfig,
  isAnnualMarket,
  readAnnualPlan,
  readAnnualPlans,
  resolveAnnualPlan,
} from './annual-plan-resolver';

function invalidChange(): never {
  throw new AppError(
    'VALIDATION_ERROR',
    'Check the plan, payment settings and change reason.',
    400,
  );
}
function denied(): never {
  throw new AppError('FORBIDDEN', 'Annual plan access denied.', 403);
}
function stale(): never {
  throw new AppError('CONFLICT', 'The configuration changed. Reload the latest version.', 409, {
    reason: 'STALE_ANNUAL_VERSION',
  });
}

async function audit(
  tx: PrismaTx,
  changedByAdminId: string,
  key: string,
  previous: AnnualPlan | ShamCashConfig,
  next: AnnualPlan | ShamCashConfig,
  reason: string,
) {
  await tx.annualPlanAudit.create({
    data: {
      key,
      changedByAdminId,
      version: next.version,
      previous: { ...previous },
      next: { ...next },
      reason,
    },
  });
}

@Injectable()
export class AnnualCatalogService {
  constructor(
    private readonly db: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  adminCatalog(): Promise<AnnualCatalog> {
    return this.db.client.$transaction(
      async (tx) => {
        const [plans, shamCash, rows] = await Promise.all([
          readAnnualPlans(tx),
          getShamCashConfig(tx),
          tx.annualPlanAudit.findMany({
            take: 30,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          }),
        ]);
        return {
          plans,
          shamCash,
          paymentMode: annualPaymentMode(this.config),
          history: rows.map((row) => ({
            ...row,
            createdAt: row.createdAt.toISOString(),
            previous: row.previous as unknown as AnnualPlan | ShamCashConfig,
            next: row.next as unknown as AnnualPlan | ShamCashConfig,
          })),
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  providerCatalog(userId: string) {
    return this.db.client.$transaction(
      async (tx) => {
        const provider = await tx.providerProfile.findFirst({
          where: {
            userId,
            deletedAt: null,
            status: 'ACTIVE',
            user: {
              status: 'ACTIVE',
              deletedAt: null,
              isActive: true,
              providerRoleRevokedAt: null,
              userRoles: { some: { role: { name: 'provider', deletedAt: null } } },
            },
          },
          select: { id: true, serviceAreaCountry: true, serviceAreaCountryCode: true },
        });
        if (!provider || !isAnnualMarket(provider)) return denied();
        const [plans, current, config] = await Promise.all([
          readAnnualPlans(tx),
          resolveAnnualPlan(tx, provider.id),
          getShamCashConfig(tx),
        ]);
        // Do not publish incomplete recipient details from an unpublished draft.
        const shamCash: ShamCashConfig =
          config.enabled && annualPaymentMode(this.config) !== 'DISABLED'
            ? config
            : {
                version: config.version,
                enabled: false,
                qrImageUrl: '',
                recipientLabel: '',
                sypPerUsd: null,
                instructionsAr: '',
                instructionsEn: '',
              };
        return { current, plans: plans.filter((p) => p.isActive), shamCash };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  updatePlan(actorId: string, code: string, body: unknown): Promise<AnnualPlan> {
    const input = planChange.safeParse(body);
    if (!input.success || code !== input.data.plan.code) return invalidChange();
    const { plan, reason } = input.data;
    return this.db.client.$transaction(async (tx) => {
      if (!(await hasCurrentAdminMembership(tx, actorId))) return denied();
      const previous = await readAnnualPlan(tx, plan.code);
      if (previous.version !== plan.version) return stale();
      const next = { ...plan, version: plan.version + 1 };
      const { count } = await tx.annualPlan.updateMany({
        where: { code, version: plan.version },
        data: { version: next.version, value: next },
      });
      if (count !== 1) return stale();
      await audit(tx, actorId, code, previous, next, reason);
      return next;
    });
  }

  updateGateway(actorId: string, body: unknown): Promise<ShamCashConfig> {
    const input = gatewayChange.safeParse(body);
    if (!input.success) return invalidChange();
    const { config, reason } = input.data;
    return this.db.client.$transaction(async (tx) => {
      if (!(await hasCurrentAdminMembership(tx, actorId))) return denied();
      const previous = await getShamCashConfig(tx);
      if (previous.version !== config.version) return stale();
      const next = { ...config, version: config.version + 1 };
      const { count } = await tx.shamCashGatewayConfig.updateMany({
        where: { id: 'shamcash', version: config.version },
        data: { version: next.version, value: next },
      });
      if (count !== 1) return stale();
      await audit(tx, actorId, 'shamcash', previous, next, reason);
      return next;
    });
  }
}
