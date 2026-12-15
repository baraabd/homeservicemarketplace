import { activeAnnualProvider } from './annual-provider';
import { AppConfigService } from '../../config/app-config.service';
import { annualPaymentMode, annualSandboxEnabled } from './annual-payment-mode';
import { randomUUID } from 'node:crypto';
import { Injectable, Optional } from '@nestjs/common';
import {
  annualPaymentCountry,
  type AnnualCatalog,
  type AnnualPlan,
  type ShamCashConfig,
  type AnnualPaymentMethod,
} from '@homeservicemarketplace/contracts';
import { Prisma, type PrismaTx } from '@homeservicemarketplace/database';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { AppError } from '../../shared/errors/app-error';
import { hasCurrentAdminMembership } from '../iam/authorization/current-admin';
import { listDestinations, readDestination, shamCashMethod } from './annual-methods';
import { ShamCashReceiptService } from './shamcash-receipt.service';
import { gatewayChange, methodChange, planChange } from './annual-plan-policy';
import {
  getShamCashConfig,
  readAnnualPlan,
  readAnnualPlans,
  resolveAnnualMembership,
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
  previous: AnnualPlan | ShamCashConfig | null,
  next: AnnualPlan | ShamCashConfig,
  reason: string,
) {
  await tx.annualPlanAudit.create({
    data: {
      key,
      changedByAdminId,
      version: next.version,
      previous: previous ? { ...previous } : Prisma.JsonNull,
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
    @Optional() private readonly receipts?: ShamCashReceiptService,
  ) {}

  adminCatalog(): Promise<AnnualCatalog> {
    return this.db.client.$transaction(
      async (tx) => {
        const [plans, shamCash, methods, rows] = await Promise.all([
          readAnnualPlans(tx),
          getShamCashConfig(tx),
          listDestinations(tx),
          tx.annualPlanAudit.findMany({
            take: 30,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          }),
        ]);
        return {
          plans,
          shamCash,
          methods,
          scannerReady: this.receipts?.ready ?? false,
          paymentMode: annualPaymentMode(this.config),
          sandboxEnabled: annualSandboxEnabled(this.config),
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
          where: { ...activeAnnualProvider, userId },
          select: { id: true, serviceAreaCountry: true, serviceAreaCountryCode: true },
        });
        if (!provider) return denied();
        const countryCode = annualPaymentCountry(provider);
        if (!countryCode) return denied();
        const selling = annualPaymentMode(this.config) !== 'DISABLED';
        const [plans, membership, config, destinations] = await Promise.all([
          readAnnualPlans(tx),
          resolveAnnualMembership(tx, provider.id),
          getShamCashConfig(tx),
          selling ? listDestinations(tx, countryCode) : [],
        ]);
        // Do not publish incomplete recipient details from an unpublished draft.
        const shamCash: ShamCashConfig =
          countryCode === 'SY' && config.enabled && selling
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
        const methods = shamCash.enabled
          ? [shamCashMethod(shamCash), ...destinations]
          : destinations;
        return {
          ...membership,
          plans: plans.filter((p) => p.isActive),
          countryCode,
          methods,
          shamCash,
        };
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

  saveMethod(actorId: string, body: unknown): Promise<AnnualPaymentMethod> {
    const input = methodChange.safeParse(body);
    if (!input.success) return invalidChange();
    const { method, reason } = input.data;
    return this.db.client.$transaction(async (tx) => {
      if (!(await hasCurrentAdminMembership(tx, actorId))) return denied();
      const { countryCode, enabled, version } = method;
      const id = method.id || randomUUID();
      const next = { ...method, id, version: version + 1 };
      const data = { value: next, enabled, version: next.version };
      let previous: AnnualPaymentMethod | null = null;
      if (version === 0) {
        await tx.annualPaymentMethod.create({ data: { id, countryCode, ...data } });
      } else {
        const where = { id, countryCode, version };
        const row = await tx.annualPaymentMethod.findUnique({ where });
        if (!row) return stale();
        previous = readDestination(row);
        if ((await tx.annualPaymentMethod.updateMany({ where, data })).count !== 1) return stale();
      }
      await audit(tx, actorId, 'method:' + id, previous, next, reason);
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
