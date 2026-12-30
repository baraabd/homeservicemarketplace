import { Prisma, PrismaClient } from '../generated/prisma';
import { marketPreset, SINGLE_ZONE_MARKETS } from './market-reference-data';

// Production market initialization for the Saudi operator command and Bamrak deployment.
//
// The production seed deliberately skips the development market registry
// (SY/SE/SA/CA, seed.ts upsertDevSupportedMarkets), so a fresh production
// database has NO supported market and provider onboarding fails closed with
// MARKET_REGISTRY_MISSING. The Saudi command writes SA only. The Bamrak
// deployment accepts an explicit country list and can initialize once.
//
// Guarantees:
//   • one transaction: the setting, its PlatformSettingHistory row and an
//     ADMIN_SETTING_UPDATED AuditEvent commit together or not at all;
//   • idempotent: an identical existing value changes nothing and writes no
//     history/audit row;
//   • never silently overwrites: a DIFFERENT existing registry is refused
//     unless the Saudi operator explicitly requests replacement;
//   • the Saudi command requires ALLOW_PROD_MARKET_INIT=true in production;
//   • tests validate the templates using the API's parseSupportedMarkets.
//
// Run: pnpm --filter @homeservicemarketplace/database market:init:ksa [--dry-run] [--replace]

export const SUPPORTED_MARKETS_KEY = 'platform_supported_markets';

export const SAUDI_LAUNCH_MARKET_REGISTRY = Object.freeze([SINGLE_ZONE_MARKETS.SA]);

export type MarketInitOutcome =
  | 'CREATED'
  | 'UNCHANGED'
  | 'REPLACED'
  | 'REFUSED_DIFFERENT'
  | 'DRY_RUN';

export interface MarketInitSummary {
  outcome: MarketInitOutcome;
  key: string;
  previousCountryCodes: string[] | null;
}

type TxCapable = Pick<PrismaClient, '$transaction'>;

export function assertMarketInitAllowed(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV === 'production' && env.ALLOW_PROD_MARKET_INIT !== 'true') {
    throw new Error(
      'Refusing to initialize the market registry in production without ALLOW_PROD_MARKET_INIT=true.',
    );
  }
}

function canonical(value: unknown): string {
  const sort = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sort)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.keys(v as Record<string, unknown>)
              .sort()
              .map((k) => [k, sort((v as Record<string, unknown>)[k])]),
          )
        : v;
  return JSON.stringify(sort(value));
}

function countryCodes(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.map((m) =>
    m && typeof m === 'object' && typeof (m as { countryCode?: unknown }).countryCode === 'string'
      ? (m as { countryCode: string }).countryCode
      : '?',
  );
}

export async function initSaudiLaunchMarket(
  client: TxCapable,
  options: { dryRun?: boolean; replace?: boolean } = {},
): Promise<MarketInitSummary> {
  return writeMarketRegistry(client, SAUDI_LAUNCH_MARKET_REGISTRY, {
    ...options,
    actorSystem: 'operator-cli:market-init-ksa',
    reason: 'K02 Saudi launch market initialization (SA, Asia/Riyadh)',
  });
}

/** Only an explicitly selected list may initialize a missing registry. A
 * deployment never replaces an administrator's market or timezone choices. */
export async function initBamrakMarkets(
  client: TxCapable,
  codes: readonly string[],
): Promise<MarketInitSummary> {
  const countries = codes.map((code) => code.trim().toUpperCase());
  if (!countries.length || new Set(countries).size !== countries.length) {
    throw new Error('Specify a non-empty list of distinct onboarding markets.');
  }
  return writeMarketRegistry(client, countries.map(marketPreset), {
    firstInstallOnly: true,
    actorSystem: 'deployment:bamrak-market-init',
    reason: 'Initialize approved Bamrak onboarding markets',
  });
}

async function writeMarketRegistry(
  client: TxCapable,
  target: readonly ReturnType<typeof marketPreset>[],
  options: {
    actorSystem: string;
    reason: string;
    firstInstallOnly?: boolean;
    dryRun?: boolean;
    replace?: boolean;
  },
): Promise<MarketInitSummary> {
  return client.$transaction(
    async (tx) => {
      // Use the same key as the admin API's lockPlatformSettings. READ COMMITTED
      // sees the preceding writer's change even if the row did not exist yet.
      const key = SUPPORTED_MARKETS_KEY;
      const lockKey = `platform_setting:${key}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
      const existing = await tx.platformSetting.findUnique({ where: { key } });
      const previousCountryCodes = existing ? countryCodes(existing.value) : null;
      if (existing && canonical(existing.value) === canonical(target)) {
        return { outcome: 'UNCHANGED', key, previousCountryCodes };
      }
      // An administrator can remove this setting to close a market. The
      // history survives deletion, so a later deploy must leave it closed.
      // An empty installation placeholder may predate onboarding setup. An
      // operator-cleared list has history and must stay closed.
      const emptyPlaceholder =
        options.firstInstallOnly && Array.isArray(existing?.value) && existing.value.length === 0;
      const previouslyConfigured =
        (!existing || emptyPlaceholder) &&
        options.firstInstallOnly &&
        (await tx.platformSettingHistory.findFirst({ where: { key }, select: { id: true } }));
      if ((existing && !emptyPlaceholder && !options.replace) || previouslyConfigured) {
        return { outcome: 'REFUSED_DIFFERENT', key, previousCountryCodes };
      }
      if (options.dryRun) {
        return { outcome: 'DRY_RUN', key, previousCountryCodes };
      }
      const data = { value: target, updatedBy: null };
      if (existing) await tx.platformSetting.update({ where: { key }, data });
      else await tx.platformSetting.create({ data: { key, ...data } });
      await tx.platformSettingHistory.create({
        data: {
          key,
          previousValue: existing ? (existing.value as Prisma.InputJsonValue) : Prisma.DbNull,
          newValue: target,
          changedBy: null,
          reason: options.reason,
        },
      });
      await tx.auditEvent.create({
        data: {
          userId: null,
          type: 'ADMIN_SETTING_UPDATED',
          metadata: {
            key,
            actorSystem: options.actorSystem,
            reason: options.reason,
            previousCountryCodes,
            newCountryCodes: target.map((market) => market.countryCode),
          },
        },
      });
      return {
        outcome: existing ? 'REPLACED' : 'CREATED',
        key,
        previousCountryCodes,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );
}

async function cliMain(): Promise<void> {
  assertMarketInitAllowed();
  const prisma = new PrismaClient({ log: [] });
  try {
    const argv = process.argv.slice(2);
    const summary = await initSaudiLaunchMarket(prisma, {
      dryRun: argv.includes('--dry-run'),
      replace: argv.includes('--replace'),
    });
    console.log(JSON.stringify({ ok: summary.outcome !== 'REFUSED_DIFFERENT', ...summary }));
    if (summary.outcome === 'REFUSED_DIFFERENT') {
      console.error(
        'A different market registry already exists. Review it, then re-run with --replace to ' +
          'replace it (the previous value is kept in PlatformSettingHistory).',
      );
      process.exitCode = 3;
    }
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  cliMain().catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`market-init failed: ${msg}`);
    process.exitCode = 1;
  });
}
