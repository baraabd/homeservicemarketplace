import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  initBamrakMarkets,
  SUPPORTED_MARKETS_KEY,
  type PrismaClient,
} from '@homeservicemarketplace/database';

import { ProviderProfileRepository } from '../../src/infrastructure/persistence/bids/provider-profile.repository';
import { PlatformSettingRepository } from '../../src/infrastructure/persistence/settings/platform-setting.repository';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { MarketRegistryService } from '../../src/modules/provider/onboarding/market/market-registry.service';
import { SupportedMarketsService } from '../../src/modules/provider/onboarding/market/supported-markets.service';
import { UnavailableMarketLocationResolver } from '../../src/modules/provider/onboarding/market/unavailable-market-location-resolver.adapter';
import { ProviderWorkAreaCitiesService } from '../../src/modules/provider/work-area/work-area-cities.service';
import { assertVersionFormat } from '../../src/modules/provider/verification/policy/policy-lifecycle';
import { parsePolicyRequirements } from '../../src/modules/provider/verification/policy/policy-payload';
import { resolveRequirements } from '../../src/modules/provider/verification/policy/requirement-resolver';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';

const suite = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
jest.setTimeout(120_000);

suite('Bamrak onboarding on a freshly migrated database', () => {
  let isolated: IsolatedDatabase | undefined;
  let db: PrismaClient;
  const where = { key: SUPPORTED_MARKETS_KEY };

  beforeEach(async () => {
    isolated = await createIsolatedDatabase('bamrak_onboarding');
    db = isolated.prisma;
  });

  afterEach(async () => {
    await isolated?.dispose();
    isolated = undefined;
  });

  async function deploy(overrides: NodeJS.ProcessEnv = {}) {
    const [target] = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    const url = new URL(process.env.DATABASE_URL!);
    url.pathname = '/' + target.name;
    url.searchParams.set('schema', 'public');
    const deployment = path.resolve(__dirname, '../../../../packages/database/dist/deploy.js');
    await promisify(execFile)(process.execPath, [deployment], {
      env: {
        ...process.env,
        NODE_ENV: 'production',
        DATABASE_URL: url.toString(),
        BAMRAK_ONBOARDING_MARKETS: 'SY',
        BAMRAK_IDENTITY_POLICY: 'identity-v1',
        BAMRAK_SERVICE_CATALOG: 'if-empty',
        ...overrides,
      },
      timeout: 60_000,
    });
  }

  it('restores country, timezone and city selection on deploy without importing any demo users', async () => {
    const prisma = { client: db } as PrismaService;
    const settings = new PlatformSettingRepository(prisma);
    const registry = new MarketRegistryService(settings);
    const markets = new SupportedMarketsService(
      registry,
      settings,
      new ProviderProfileRepository(prisma),
      new UnavailableMarketLocationResolver(),
    );
    const cities = new ProviderWorkAreaCitiesService(prisma, registry);
    await expect(markets.list('new-provider')).rejects.toMatchObject({
      status: 503,
      details: { reason: 'MARKET_REGISTRY_MISSING' },
    });

    await deploy();
    await deploy();
    expect(await db.user.count()).toBe(0);
    expect(await db.platformSettingHistory.count({ where })).toBe(1);
    expect(
      await db.auditEvent.count({
        where: {
          type: 'ADMIN_SETTING_UPDATED',
          metadata: { path: ['key'], equals: SUPPORTED_MARKETS_KEY },
        },
      }),
    ).toBe(1);
    expect((await markets.list('new-provider')).markets).toMatchObject([
      { countryCode: 'SY', timezone: { kind: 'RESOLVED', id: 'Asia/Damascus' } },
    ]);
    const syria = await cities.list('SY');
    expect(syria.catalogAvailable).toBe(true);
    const cityId = 'geonames-170063';
    expect(syria.cities).toContainEqual(expect.objectContaining({ id: cityId, nameEn: 'Aleppo' }));
    await expect(cities.resolve({ countryCode: 'SY', cityId })).resolves.toMatchObject({
      id: cityId,
    });
    await expect(cities.list('SE')).rejects.toMatchObject({
      details: { reason: 'MARKET_NOT_SUPPORTED' },
    });
    await expect(cities.list('SA')).rejects.toMatchObject({
      details: { reason: 'MARKET_NOT_SUPPORTED' },
    });
  });

  it('fills only a never-configured empty registry and preserves a subsequent closure', async () => {
    await db.platformSetting.create({ data: { ...where, value: [] } });
    await deploy();
    const registry = await db.platformSetting.findUniqueOrThrow({ where });
    expect(registry.value).toMatchObject([
      { countryCode: 'SY', enabled: true, defaultTimezone: 'Asia/Damascus' },
    ]);
    await db.platformSetting.update({ where, data: { value: [] } });
    await deploy();
    expect((await db.platformSetting.findUniqueOrThrow({ where })).value).toEqual([]);
    expect(await db.platformSettingHistory.count({ where })).toBe(1);
  });

  it('retains a previously configured second country and rejects cross-country cities', async () => {
    await deploy({ BAMRAK_ONBOARDING_MARKETS: 'SY,SE' });
    await deploy();
    const prisma = { client: db } as PrismaService;
    const registry = new MarketRegistryService(new PlatformSettingRepository(prisma));
    expect((await registry.enabled()).map(({ countryCode }) => countryCode)).toEqual(['SY', 'SE']);
    const cities = new ProviderWorkAreaCitiesService(prisma, registry);
    await expect(
      cities.resolve({ countryCode: 'SE', cityId: 'geonames-170063' }),
    ).rejects.toMatchObject({
      details: { reason: 'CITY_COUNTRY_MISMATCH' },
    });
  });

  it('creates a usable first-step identity policy once and respects later admin decisions', async () => {
    await deploy({
      BAMRAK_ONBOARDING_MARKETS: '',
      BAMRAK_IDENTITY_POLICY: '',
      BAMRAK_SERVICE_CATALOG: '',
    });
    expect(await db.verificationRequirementPolicy.count()).toBe(0);
    expect(await db.platformSetting.findUnique({ where })).toBeNull();
    expect(await db.serviceCategory.count()).toBe(0);
    await deploy();
    const rows = await db.verificationRequirementPolicy.findMany();
    expect(rows).toHaveLength(2);
    const policies = rows.map((row) => {
      assertVersionFormat(row.version);
      const requirements = parsePolicyRequirements(row.requirements, {
        categoryId: row.categoryId,
        maxDocuments: 10,
      });
      return { ...row, requirements };
    });
    function required(providerType: 'BUSINESS' | 'INDIVIDUAL' | null, country: string | null) {
      const resolved = resolveRequirements({
        providerType,
        country,
        categoryIds: [],
        policies,
        at: new Date(),
      });
      expect(resolved.verificationRequired).toBe(true);
      return resolved.requirements.map((r) => r.kind);
    }
    expect(required(null, null)).toEqual(['INDIVIDUAL_IDENTITY']);
    expect(required('INDIVIDUAL', 'SY')).toEqual(['INDIVIDUAL_IDENTITY']);
    expect(required('BUSINESS', 'SY')).toEqual([
      'AUTHORIZED_REPRESENTATIVE_IDENTITY',
      'BUSINESS_REGISTRATION',
    ]);
    const leaf = await db.serviceCategory.findFirstOrThrow({
      where: { isLeaf: true, isActive: true },
    });
    await db.serviceCategory.update({ where: { id: leaf.id }, data: { isActive: false } });
    await db.verificationRequirementPolicy.updateMany({ data: { retiredAt: new Date() } });
    await deploy();
    expect(await db.serviceCategory.findUnique({ where: { id: leaf.id } })).toMatchObject({
      isActive: false,
    });
    expect(await db.verificationRequirementPolicy.count({ where: { retiredAt: null } })).toBe(0);
    expect(await db.auditEvent.count({ where: { type: 'VERIFICATION_POLICY_PUBLISHED' } })).toBe(2);
    expect(await db.verificationCase.count()).toBe(0);
  });

  it('refuses to publish a policy that exceeds configured evidence limits', async () => {
    await db.platformSetting.create({
      data: { key: 'verification_policy_max_documents', value: 1 },
    });
    await expect(deploy()).rejects.toThrow(/Database deployment failed/);
    expect(await db.verificationRequirementPolicy.count()).toBe(0);
    expect(await db.auditEvent.count({ where: { type: 'VERIFICATION_POLICY_PUBLISHED' } })).toBe(0);
  });

  it('serializes competing jobs and never replaces an existing operator decision', async () => {
    const apply = () => initBamrakMarkets(db, ['SY']);
    const results = await Promise.all([apply(), apply()]);
    expect(results.map((r) => r.outcome).sort()).toEqual(['CREATED', 'UNCHANGED']);
    const stored = await db.platformSetting.findUniqueOrThrow({ where });
    await expect(initBamrakMarkets(db, ['SY', 'SA'])).resolves.toMatchObject({
      outcome: 'REFUSED_DIFFERENT',
      previousCountryCodes: ['SY'],
    });
    expect(await db.platformSetting.findUnique({ where })).toEqual(stored);
    expect(await db.platformSettingHistory.count({ where })).toBe(1);
  });
});
