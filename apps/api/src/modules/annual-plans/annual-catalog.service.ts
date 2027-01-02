import { salesAllowedIn } from '../../config/commercial-market';
import { hasStoreCommitment } from './shamcash.repository';
import { activeAnnualProvider } from './annual-provider';
import { AppConfigService } from '../../config/app-config.service';
import { annualPaymentMode, annualSandboxEnabled } from './annual-payment-mode';
import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  annualPaymentCountry,
  isSypPaymentText,
  type AnnualCatalog,
  type AnnualPlan,
  type PublicAnnualPlan,
  type ShamCashConfig,
  type AnnualPaymentMethod,
} from '@homeservicemarketplace/contracts';
import { Prisma, type PrismaTx } from '@homeservicemarketplace/database';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import {
  RESTRICTED_OBJECT_STORAGE,
  type RestrictedObjectStoragePort,
} from '../../infrastructure/storage/restricted-object-storage.port';
import {
  MALWARE_SCANNER_PORT,
  type MalwareScannerPort,
} from '../provider/verification/media/malware-scanner.port';
import { canRenderPrivateReceipt } from './annual-image';
import { receiptAvailability } from './shamcash-readiness';
import { AnnualQrStorage } from './annual-qr-storage';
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

function auditSnapshot<T extends AnnualPlan | ShamCashConfig | null>(value: T): T {
  if (!value) return value;
  // Project legacy revisions without rewriting their immutable audit evidence.
  const snapshot = { ...value };
  Reflect.deleteProperty(snapshot, 'annualPriceUsd');
  Reflect.deleteProperty(snapshot, 'sypPerUsd');
  if ('qrImageUrl' in snapshot) {
    if (/^(?:(?:s3|b2)-annual-qr|data):/u.test(snapshot.qrImageUrl)) snapshot.qrImageUrl = '';
    for (const key of ['instructionsAr', 'instructionsEn'] as const) {
      if (snapshot[key] && !isSypPaymentText(snapshot[key])) snapshot[key] = '';
    }
    if (
      'checkoutUrl' in snapshot &&
      typeof snapshot.checkoutUrl === 'string' &&
      (!isSypPaymentText(snapshot.checkoutUrl) || snapshot.checkoutUrl.includes('{amount}'))
    ) {
      snapshot.checkoutUrl = '';
    }
  }
  return snapshot;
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
      previous: previous ? { ...auditSnapshot(previous) } : Prisma.JsonNull,
      next: { ...auditSnapshot(next) },
      reason,
    },
  });
}

@Injectable()
export class AnnualCatalogService {
  private readonly qr: AnnualQrStorage;
  private readonly privateReceiptStorage: boolean;

  constructor(
    private readonly db: PrismaService,
    private readonly config: AppConfigService,
    @Optional() private readonly receipts?: ShamCashReceiptService,
    @Optional() @Inject(RESTRICTED_OBJECT_STORAGE) objects?: RestrictedObjectStoragePort,
    @Optional() @Inject(MALWARE_SCANNER_PORT) scanner?: MalwareScannerPort,
  ) {
    this.privateReceiptStorage = canRenderPrivateReceipt(config, objects);
    if (
      config.get('STORAGE_DRIVER') === 'b2' &&
      (!objects || (!scanner && !this.privateReceiptStorage))
    ) {
      throw new Error('Missing private B2 payment image dependencies.');
    }
    this.qr = new AnnualQrStorage(config.get('STORAGE_DRIVER'), objects, scanner);
  }

  async publicPlans(): Promise<PublicAnnualPlan[]> {
    const plans = await readAnnualPlans(this.db.client);
    // Allowlist at runtime. Future admin-only fields must never leak to a visitor.
    return plans
      .filter((plan) => plan.isActive)
      .map((plan) => ({
        code: plan.code,
        nameAr: plan.nameAr,
        nameEn: plan.nameEn,
        annualPriceSyp: plan.annualPriceSyp,
        maxSpecialties: plan.maxSpecialties,
        maxRadiusKm: plan.maxRadiusKm,
        mapDelayMinutes: plan.mapDelayMinutes,
        maxConcurrentActiveJobs: plan.maxConcurrentActiveJobs,
        maxScheduledJobs: plan.maxScheduledJobs,
        allowScheduledQueueWhenBusy: plan.allowScheduledQueueWhenBusy,
        directBookingEnabled: plan.directBookingEnabled,
      }));
  }

  async adminCatalog(): Promise<AnnualCatalog> {
    const scannerReady = (await this.receipts?.checkScanner()) ?? false;
    const catalog = await this.db.client.$transaction(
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
          ...(await receiptAvailability(tx, this.privateReceiptStorage, scannerReady)),
          paymentMode: annualPaymentMode(this.config),
          sandboxEnabled: annualSandboxEnabled(this.config),
          history: rows.map((row) => ({
            ...row,
            createdAt: row.createdAt.toISOString(),
            previous: auditSnapshot(row.previous as unknown as AnnualPlan | ShamCashConfig | null),
            next: auditSnapshot(row.next as unknown as AnnualPlan | ShamCashConfig),
          })),
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
    return this.qr.hydrate(catalog);
  }

  async providerCatalog(userId: string) {
    const scannerReady = (await this.receipts?.checkScanner()) ?? false;
    const catalog = await this.db.client.$transaction(
      async (tx) => {
        const provider = await tx.providerProfile.findFirst({
          where: { ...activeAnnualProvider, userId },
          select: { id: true, serviceAreaCountry: true, serviceAreaCountryCode: true },
        });
        if (!provider) return denied();
        const countryCode = annualPaymentCountry(provider);
        if (!countryCode) return denied();
        const storeLocked = await hasStoreCommitment(tx, provider.id, new Date());
        const selling =
          salesAllowedIn(countryCode, this.config) &&
          !storeLocked &&
          annualPaymentMode(this.config) !== 'DISABLED';
        // Keep the scanner probe outside the transaction. An unavailable receipt
        // route must never expose an unusable transfer destination.
        const availability = await receiptAvailability(
          tx,
          this.privateReceiptStorage,
          scannerReady,
          countryCode,
        );
        const [plans, membership, config, destinations] = await Promise.all([
          readAnnualPlans(tx),
          resolveAnnualMembership(tx, provider.id),
          getShamCashConfig(tx),
          selling && (scannerReady || availability.manualFallbackAvailable)
            ? listDestinations(tx, countryCode)
            : [],
        ]);
        // Do not publish incomplete recipient details from an unpublished draft.
        const shamCash: ShamCashConfig =
          countryCode === 'SY' &&
          config.enabled &&
          selling &&
          (scannerReady || availability.manualReviewEnabled)
            ? config
            : {
                version: config.version,
                enabled: false,
                qrImageUrl: '',
                recipientLabel: '',
                instructionsAr: '',
                instructionsEn: '',
              };
        const methods = shamCash.enabled
          ? [shamCashMethod(shamCash), ...destinations]
          : destinations;
        return {
          ...membership,
          storeLocked,
          plans: plans.filter((p) => p.isActive),
          countryCode,
          methods,
          shamCash,
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
    return this.qr.hydrate(catalog);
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
    if (!salesAllowedIn(method.countryCode, this.config)) return invalidChange();
    const id = method.id || randomUUID();
    return this.saveDestination(actorId, { ...method, id }, reason, {
      id,
      countryCode: method.countryCode,
    });
  }

  updateGateway(actorId: string, body: unknown): Promise<ShamCashConfig> {
    const input = gatewayChange.safeParse(body);
    if (!input.success) return invalidChange();
    const { config, reason } = input.data;
    return this.saveDestination(actorId, config, reason);
  }

  private async saveDestination<T extends ShamCashConfig>(
    actorId: string,
    input: T,
    reason: string,
    method?: { id: string; countryCode: string },
  ): Promise<T> {
    const { version, enabled, qrImageUrl } = input;
    const current = async (tx: PrismaTx) => {
      if (!method) return getShamCashConfig(tx);
      const row = await tx.annualPaymentMethod.findUnique({ where: method });
      return row ? readDestination(row) : null;
    };
    const check = async (tx: PrismaTx) => {
      if (!(await hasCurrentAdminMembership(tx, actorId))) return denied();
      const previous = version === 0 ? null : await current(tx);
      if ((previous?.version ?? 0) !== version) return stale();
      return previous;
    };

    // Recheck access and revision in the committing transaction after remote I/O.
    const driver = this.config.get('STORAGE_DRIVER');
    // The existing opt-in for publishing a QR is separate from receipt intake.
    const manualShamCash =
      !method &&
      this.privateReceiptStorage &&
      this.config.get('ANNUAL_SHAMCASH_MANUAL_REVIEW') === true;
    const upload = (driver === 'b2' || manualShamCash) && qrImageUrl.startsWith('data:');
    const before = upload ? await check(this.db.client) : null;
    const image = upload
      ? await this.qr.upload(qrImageUrl, before?.qrImageUrl, manualShamCash)
      : { value: qrImageUrl, uri: qrImageUrl };
    const stored = image.value;
    const next = { ...input, qrImageUrl: image.uri, version: version + 1 };
    const value: ShamCashConfig | AnnualPaymentMethod = { ...next, qrImageUrl: stored };
    let replaced: string | undefined;
    try {
      replaced = await this.db.client.$transaction(async (tx) => {
        const previous = await check(tx);
        const data = { value: { ...value }, version: next.version };
        if (!method) {
          const where = { id: 'shamcash', version };
          if ((await tx.shamCashGatewayConfig.updateMany({ where, data })).count !== 1)
            return stale();
        } else if (version === 0) {
          await tx.annualPaymentMethod.create({ data: { ...method, ...data, enabled } });
        } else {
          const where = { ...method, version };
          const update = await tx.annualPaymentMethod.updateMany({
            where,
            data: { ...data, enabled },
          });
          if (update.count !== 1) return stale();
        }
        await audit(
          tx,
          actorId,
          method ? 'method:' + method.id : 'shamcash',
          previous,
          value,
          reason,
        );
        return previous?.qrImageUrl;
      });
    } catch (error) {
      // A lost commit response must never delete a published image.
      if (upload && stored !== before?.qrImageUrl) {
        const linked = await current(this.db.client).then(
          (row) => row?.qrImageUrl === stored,
          () => true,
        );
        if (!linked) await this.qr.discard(stored);
      }
      throw error;
    }
    if (replaced && replaced !== stored) await this.qr.discard(replaced);
    return next;
  }
}
