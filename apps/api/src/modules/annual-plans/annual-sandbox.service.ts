import { entityReference } from '../../shared/identity/entity-reference';
import { Injectable } from '@nestjs/common';
import {
  isAnnualMarket,
  type AnnualSandboxChange,
  type AnnualSandboxEvent,
  type AnnualSandboxProvider,
  type AnnualSandboxView,
} from '@homeservicemarketplace/contracts';
import type { AnnualPlanSimulation, Prisma, PrismaTx } from '@homeservicemarketplace/database';
import { z } from 'zod';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { AppError } from '../../shared/errors/app-error';
import { hasCurrentAdminMembership } from '../iam/authorization/current-admin';
import { annualSandboxEnabled } from './annual-payment-mode';
import { planCodes } from './annual-plan-policy';
import {
  lockAnnualProvider,
  readAnnualPlan,
  resolveAnnualMembership,
} from './annual-plan-resolver';
import { activeAnnualProvider } from './annual-provider';
import { pendingReviewProblem } from './shamcash.repository';
import { conflict } from './shamcash.policy';

// Only the local simulator can target a draft. The checkout and payment
// repositories still require an ACTIVE provider. Keep all owner/role checks.
const sandboxProvider = {
  ...activeAnnualProvider,
  status: { in: ['ACTIVE', 'DRAFT'] },
} satisfies Prisma.ProviderProfileWhereInput;

const revision = z.int().min(0).max(2147483646);
const base = {
  expectedVersion: revision,
  reason: z
    .string()
    .trim()
    .min(5)
    .max(500)
    .refine((s) => Array.from(s).length >= 5),
};
const code = z.enum(planCodes);
const actions = z.enum(['GRANT', 'REVERT', 'EXPIRE']);
const changeInput: z.ZodType<AnnualSandboxChange> = z.discriminatedUnion('action', [
  z.strictObject({
    ...base,
    action: z.literal('GRANT'),
    planCode: code,
    durationDays: z.int().min(1).max(365),
    planVersion: revision.min(1),
  }),
  z.strictObject({ ...base, action: z.enum(['EXPIRE', 'REVERT']) }),
]);
const fields = {
  publicCode: true,
  id: true,
  displayName: true,
  serviceAreaCity: true,
  serviceAreaCountryCode: true,
  serviceAreaCountry: true,
} as const;

function unavailable(): never {
  throw new AppError('NOT_FOUND', 'Subscription simulation unavailable.', 404);
}

function provider(row: {
  publicCode: string;
  id: string;
  displayName: string;
  serviceAreaCity: string | null;
}): AnnualSandboxProvider {
  return {
    id: row.id,
    publicCode: row.publicCode,
    displayName: row.displayName,
    city: row.serviceAreaCity,
  };
}

function event(row: AnnualPlanSimulation): AnnualSandboxEvent {
  return {
    version: row.version,
    action: actions.parse(row.action),
    planCode: code.nullable().parse(row.planCode),
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt?.toISOString() ?? null,
    changedByAdminId: row.changedByAdminId,
    reason: row.reason,
  };
}

async function view(tx: PrismaTx, id: string, now: Date): Promise<AnnualSandboxView> {
  const row = await tx.providerProfile.findFirst({
    where: { ...sandboxProvider, id },
    select: fields,
  });
  if (!row || !isAnnualMarket(row)) return unavailable();
  const [membership, term, pending, history] = await Promise.all([
    resolveAnnualMembership(tx, id, now),
    // A copied database may contain terms bound to a different ledger.
    // Block those too, without returning any transaction details.
    tx.providerSubscription.findFirst({
      where: {
        providerProfileId: id,
        status: { in: ['ACTIVE', 'SUSPENDED'] },
        periods: { some: { endsAt: { gt: now } } },
      },
      select: { id: true },
    }),
    pendingReviewProblem(tx, id),
    tx.annualPlanSimulation.findMany({
      where: { providerProfileId: id },
      orderBy: { version: 'desc' },
      take: 20,
    }),
  ]);
  return {
    provider: provider(row),
    ...membership,
    blocked: Boolean(term || pending),
    version: history[0]?.version ?? 0,
    history: history.map(event),
  };
}

@Injectable()
export class AnnualSandboxService {
  constructor(
    private readonly db: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  private requireSandbox() {
    if (!annualSandboxEnabled(this.config)) unavailable();
  }

  async search(query: unknown): Promise<{ items: AnnualSandboxProvider[] }> {
    this.requireSandbox();
    const q = z.string().trim().min(2).max(80).safeParse(query);
    if (!q.success) throw new AppError('VALIDATION_ERROR', 'Enter a name or provider ID.', 400);
    const name = q.data.replace(/[\\%_]/gu, '\\$&');
    const rows = await this.db.client.providerProfile.findMany({
      where: {
        ...sandboxProvider,
        AND: [
          { OR: [{ serviceAreaCountryCode: 'SY' }, { serviceAreaCountryCode: null }] },
          {
            OR: [entityReference(q.data), { displayName: { contains: name, mode: 'insensitive' } }],
          },
        ],
      },
      select: fields,
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
      take: 30,
    });
    return { items: rows.filter(isAnnualMarket).slice(0, 15).map(provider) };
  }

  detail(id: string) {
    this.requireSandbox();
    return this.db.client.$transaction((tx) => view(tx, id, new Date()), {
      isolationLevel: 'RepeatableRead',
    });
  }

  change(actor: string, id: string, raw: unknown) {
    this.requireSandbox();
    const input = changeInput.safeParse(raw);
    if (!input.success) throw new AppError('VALIDATION_ERROR', 'Invalid simulation change.', 400);
    const cmd = input.data;
    return this.db.client.$transaction(async (tx) => {
      // Serialize with the existing ShamCash submission and approval path.
      await lockAnnualProvider(tx, id);
      if (!(await hasCurrentAdminMembership(tx, actor)))
        throw new AppError('FORBIDDEN', 'Administrator required.', 403);
      const now = new Date();
      const before = await view(tx, id, now);
      if (before.version !== cmd.expectedVersion) throw conflict('STALE_SIMULATION');
      if (before.blocked) throw conflict('PAYMENT_IN_PROGRESS');
      if (cmd.action === 'GRANT') {
        await tx.$queryRaw`SELECT code FROM "AnnualPlan" WHERE code=${cmd.planCode} FOR SHARE`;
        const plan = await readAnnualPlan(tx, cmd.planCode);
        if (!plan.isActive || plan.version !== cmd.planVersion)
          throw conflict('STALE_ANNUAL_VERSION');
      } else if (!before.simulation) throw conflict('SIMULATION_ENDED');
      await tx.annualPlanSimulation.create({
        data: {
          providerProfileId: id,
          version: before.version + 1,
          changedByAdminId: actor,
          action: cmd.action,
          reason: cmd.reason,
          startsAt: now,
          ...(cmd.action === 'GRANT'
            ? {
                planCode: cmd.planCode,
                endsAt: new Date(now.getTime() + cmd.durationDays * 86400000),
              }
            : {}),
        },
      });
      return view(tx, id, now);
    });
  }
}
