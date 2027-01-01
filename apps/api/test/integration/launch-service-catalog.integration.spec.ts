import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { Test } from '@nestjs/testing';
import { SERVICE_GROUPS, SERVICE_SPECIALTIES } from '@homeservicemarketplace/contracts';
import type { PrismaClient } from '@homeservicemarketplace/database';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';

import { AppConfigService } from '../../src/config/app-config.service';
import { OutboxRepository } from '../../src/infrastructure/outbox/outbox.repository';
import { AddressRepository } from '../../src/infrastructure/persistence/addresses/address.repository';
import { ProviderProfileRepository } from '../../src/infrastructure/persistence/bids/provider-profile.repository';
import { AuditEventRepository } from '../../src/infrastructure/persistence/iam/audit-event.repository';
import { UserRepository } from '../../src/infrastructure/persistence/iam/user.repository';
import { ProviderOnboardingDraftRepository } from '../../src/infrastructure/persistence/provider/provider-onboarding-draft.repository';
import { ServiceRequestRepository } from '../../src/infrastructure/persistence/requests/service-request.repository';
import { ServiceRequestEventRepository } from '../../src/infrastructure/persistence/requests/service-request-event.repository';
import { ProviderCategoryApplicationRepository } from '../../src/infrastructure/persistence/services/provider-category-application.repository';
import { ServiceCategoryRepository } from '../../src/infrastructure/persistence/services/service-category.repository';
import { PlatformSettingRepository } from '../../src/infrastructure/persistence/settings/platform-setting.repository';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { TransactionRunner } from '../../src/infrastructure/prisma/transaction.runner';
import { STORAGE_PORT } from '../../src/infrastructure/storage/storage.port';
import { AdminAuditService } from '../../src/modules/admin/admin-audit.service';
import { AdminCatalogService } from '../../src/modules/admin/catalog/admin-catalog.service';
import { AnnualCatalogService } from '../../src/modules/annual-plans/annual-catalog.service';
import { AnnualSandboxService } from '../../src/modules/annual-plans/annual-sandbox.service';
import { AuditService } from '../../src/modules/iam/audit/audit.service';
import { RequestMediaService } from '../../src/modules/media/request-media.service';
import { ProviderOnboardingWizardService } from '../../src/modules/provider/onboarding/provider-onboarding-wizard.service';
import { MarketRegistryService } from '../../src/modules/provider/onboarding/market/market-registry.service';
import { ProviderOnboardingDefaultsService } from '../../src/modules/provider/onboarding/market/onboarding-defaults.service';
import { ProviderServiceAreaExpansionService } from '../../src/modules/provider/onboarding/service-area/expansion/provider-service-area-expansion.service';
import { RequestsService } from '../../src/modules/requests/requests.service';
import { ServicesService } from '../../src/modules/services/services.service';
import { ServicesController } from '../../src/modules/services/services.controller';

const suite = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
const cli = path.resolve(__dirname, '../../../../packages/database/dist/service-catalog-init.js');
const exec = promisify(execFile);
const catalogSize = SERVICE_GROUPS.length + SERVICE_SPECIALTIES.length;
jest.setTimeout(90_000);

suite('launch catalog operator and marketplace consumers (PostgreSQL)', () => {
  let isolated: IsolatedDatabase | undefined;
  let db: PrismaClient;
  let url: URL;

  beforeEach(async () => {
    isolated = await createIsolatedDatabase('launch_catalog');
    db = isolated.prisma;
    const [target] = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    url = new URL(process.env.DATABASE_URL!);
    url.pathname = '/' + target.name;
    url.searchParams.set('schema', 'public');
  });
  afterEach(async () => {
    await isolated?.dispose();
    isolated = undefined;
  });

  async function run(args: string[] = [], env = {}) {
    const { stdout } = await exec(process.execPath, [cli, ...args], {
      env: {
        ...process.env,
        DATABASE_URL: url.toString(),
        ALLOW_HOSTED_CATALOG_INIT: 'true',
        ...env,
      },
    });
    return JSON.parse(stdout) as {
      mode: string;
      blocked: boolean;
      plan: { slug: string; action: string }[];
    };
  }

  it('previews without writes, serializes concurrent applies and replays without audit noise', async () => {
    const rolesBefore = await db.role.findMany({ orderBy: { name: 'asc' } });
    const settingsBefore = await db.platformSetting.findMany({ orderBy: { key: 'asc' } });
    const preview = await run();
    expect(preview.mode).toBe('preview');
    expect(SERVICE_SPECIALTIES).toHaveLength(24);
    expect(preview.plan.filter((p) => p.action === 'create')).toHaveLength(catalogSize);
    expect(await db.serviceCategory.count()).toBe(0);
    expect(await db.auditEvent.count()).toBe(0);
    await expect(
      run(['--apply'], { NODE_ENV: 'production', ALLOW_HOSTED_CATALOG_INIT: '' }),
    ).rejects.toThrow(/ALLOW_HOSTED_CATALOG_INIT/);
    const applied = await Promise.all([run(['--apply']), run(['--apply'])]);
    expect(
      applied.map((r) => r.plan.filter((p) => p.action === 'create').length).sort((a, b) => a - b),
    ).toEqual([0, catalogSize]);
    const before = await db.serviceCategory.findMany({ orderBy: { slug: 'asc' } });
    expect((await run(['--apply'])).plan.every((p) => p.action === 'keep')).toBe(true);
    expect(await db.serviceCategory.findMany({ orderBy: { slug: 'asc' } })).toEqual(before);
    expect(await db.auditEvent.count({ where: { type: 'ADMIN_CATEGORY_CREATED' } })).toBe(
      catalogSize,
    );
    expect(await db.user.count()).toBe(0);
    expect(await db.providerProfile.count()).toBe(0);
    expect(await db.providerCategoryApplication.count()).toBe(0);
    expect(await db.role.findMany({ orderBy: { name: 'asc' } })).toEqual(rolesBefore);
    expect(await db.platformSetting.findMany({ orderBy: { key: 'asc' } })).toEqual(settingsBefore);
  });

  it('requires explicit adoption and keeps an existing request on the same legacy leaf ID', async () => {
    const leaf = await db.serviceCategory.create({
      data: {
        slug: 'plumbing',
        labelEn: 'Plumbing',
        labelAr: 'سباكة',
        icon: 'custom',
        sortOrder: 18,
      },
    });
    const user = await db.user.create({
      data: { firstName: 'Catalog', lastName: 'Test', email: 'legacy@example.test' },
    });
    const job = await db.serviceRequest.create({
      data: {
        seekerUserId: user.id,
        categoryId: leaf.id,
        scheduleType: 'ASAP',
        addressSnapshot: {},
      },
    });
    await expect(run(['--apply'])).rejects.toMatchObject({
      code: 1,
      stdout: expect.stringContaining('Existing flat specialty'),
    });
    expect(await db.serviceCategory.count()).toBe(1);
    await run(['--adopt-flat', '--apply']);
    const group = await db.serviceCategory.findUniqueOrThrow({
      where: { slug: 'home-maintenance' },
    });
    expect(
      await db.serviceRequest.findUniqueOrThrow({
        where: { id: job.id },
        include: { category: true },
      }),
    ).toMatchObject({
      categoryId: leaf.id,
      category: { parentId: group.id, isLeaf: true, icon: 'custom', sortOrder: 18 },
    });
    expect(await db.auditEvent.count({ where: { type: 'ADMIN_CATEGORY_UPDATED' } })).toBe(1);
    const updatedLeaf = await db.serviceCategory.findUniqueOrThrow({ where: { id: leaf.id } });
    expect(updatedLeaf.labelAr).toBe('التمديدات الصحية');
    expect((await run(['--apply'])).plan.every((item) => item.action === 'keep')).toBe(true);
  });

  it('preserves retired rows, editorial changes and alternate slugs, blocking the entire batch', async () => {
    const retired = {
      slug: 'cleaning',
      labelEn: 'Cleaning',
      labelAr: 'تنظيف',
      icon: 'x',
      isActive: false,
      deletedAt: new Date(),
    };
    await db.serviceCategory.createMany({
      data: [
        retired,
        { slug: 'plumbing', labelEn: 'Custom plumbing', labelAr: 'سباكة', icon: 'x' },
        { slug: 'electrician', labelEn: ' ELECTRICAL ', labelAr: 'كهربائي', icon: 'x' },
      ],
    });
    const before = await db.serviceCategory.findMany({ orderBy: { slug: 'asc' } });
    await expect(run(['--adopt-flat', '--apply'])).rejects.toMatchObject({
      code: 1,
      stdout: expect.stringContaining('Conflicting slug or label on electrician'),
    });
    expect(await db.serviceCategory.findMany({ orderBy: { slug: 'asc' } })).toEqual(before);
    expect(await db.auditEvent.count()).toBe(0);
  });

  it('rolls back all categories and audit records on a late insert failure', async () => {
    await db.$executeRaw`ALTER TABLE "ServiceCategory" ADD CONSTRAINT catalog_test_failure CHECK (slug <> 'painting')`;
    await expect(run(['--apply'])).rejects.toMatchObject({ code: 1 });
    expect(await db.serviceCategory.count()).toBe(0);
    expect(await db.auditEvent.count()).toBe(0);
  });

  it('expands an existing catalog once and preserves request links, custom labels and retired entries', async () => {
    const plumbing = await db.serviceCategory.create({
      data: {
        slug: 'plumbing',
        labelEn: 'Plumbing',
        labelAr: 'سباكة',
        icon: 'custom-icon',
        sortOrder: 91,
      },
    });
    const custom = await db.serviceCategory.create({
      data: {
        slug: 'electrical',
        labelEn: 'Custom electrical',
        labelAr: 'كهرباء مخصصة',
        icon: 'custom',
        sortOrder: 92,
      },
    });
    const inactive = await db.serviceCategory.create({
      data: {
        slug: 'cleaning',
        labelEn: 'Cleaning',
        labelAr: 'تنظيف',
        icon: 'retired',
        isActive: false,
      },
    });
    const archived = await db.serviceCategory.create({
      data: {
        slug: 'ac-repair',
        labelEn: 'AC Repair',
        labelAr: 'صيانة تكييف',
        icon: 'archived',
        deletedAt: new Date(),
      },
    });
    const user = await db.user.create({
      data: {
        firstName: 'Catalog',
        lastName: 'Migration',
        email: 'catalog-migration@example.test',
      },
    });
    const job = await db.serviceRequest.create({
      data: {
        seekerUserId: user.id,
        categoryId: plumbing.id,
        scheduleType: 'ASAP',
        addressSnapshot: {},
      },
    });
    const migration = await readFile(
      path.resolve(
        __dirname,
        '../../../../packages/database/prisma/migrations/20261207114000_expand_service_catalog/migration.sql',
      ),
      'utf8',
    );
    await db.$executeRawUnsafe(migration);

    expect(await db.serviceCategory.count({ where: { isLeaf: true } })).toBe(24);
    expect(
      await db.serviceCategory.findUniqueOrThrow({ where: { id: plumbing.id } }),
    ).toMatchObject({
      labelAr: 'التمديدات الصحية',
      labelEn: 'Plumbing and sanitary installations',
      icon: 'custom-icon',
      sortOrder: 91,
      parentId: plumbing.parentId,
    });
    expect(await db.serviceRequest.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({
      categoryId: plumbing.id,
    });
    for (const before of [custom, inactive, archived]) {
      expect(await db.serviceCategory.findUniqueOrThrow({ where: { id: before.id } })).toEqual(
        before,
      );
    }
    const beforeReplay = await db.serviceCategory.findMany({ orderBy: { slug: 'asc' } });
    const auditCount = await db.auditEvent.count();
    await db.$executeRawUnsafe(migration);
    expect(await db.serviceCategory.findMany({ orderBy: { slug: 'asc' } })).toEqual(beforeReplay);
    expect(await db.auditEvent.count()).toBe(auditCount);
  });

  function buildMarketplace() {
    return Test.createTestingModule({
      controllers: [ServicesController],
      providers: [
        { provide: PrismaService, useValue: { client: db } },
        {
          provide: AppConfigService,
          useValue: {
            get: (key: string) =>
              key === 'APP_ENV' || key === 'NODE_ENV' ? 'test' : 'catalog-integration-test',
          },
        },
        { provide: STORAGE_PORT, useValue: {} },
        ServiceCategoryRepository,
        ServicesService,
        AdminAuditService,
        AdminCatalogService,
        AnnualCatalogService,
        AnnualSandboxService,
        ProviderProfileRepository,
        ProviderOnboardingDraftRepository,
        ProviderCategoryApplicationRepository,
        PlatformSettingRepository,
        UserRepository,
        AuditEventRepository,
        AuditService,
        TransactionRunner,
        MarketRegistryService,
        ProviderOnboardingDefaultsService,
        ProviderServiceAreaExpansionService,
        ProviderOnboardingWizardService,
        ServiceRequestRepository,
        ServiceRequestEventRepository,
        AddressRepository,
        OutboxRepository,
        RequestMediaService,
        RequestsService,
      ],
    }).compile();
  }

  it('applies admin changes to the Basic radius before choosing a country, preserving explicit travel preferences', async () => {
    const app = await buildMarketplace();
    try {
      const admin = await db.user.create({
        data: {
          firstName: 'Catalog',
          lastName: 'Admin',
          email: 'admin@example.test',
          status: 'ACTIVE',
          userRoles: { create: { role: { create: { name: 'admin' } } } },
        },
      });
      const provider = await db.user.create({
        data: {
          firstName: 'Trial',
          lastName: 'Provider',
          email: 'trial@example.test',
          providerProfile: { create: { displayName: 'Trial Provider', initials: 'TP' } },
        },
      });
      const onboarding = app.get(ProviderOnboardingWizardService);
      const plans = app.get(AnnualCatalogService);
      const initial = await onboarding.get(provider.id);
      const riding = await onboarding.patchStep(provider.id, 'EXPERIENCE', {
        version: initial.version,
        transportModes: ['MOTORCYCLE'],
      });
      const basic = (await plans.adminCatalog()).plans.find((p) => p.code === 'basic')!;
      expect(riding.data.matchingRadiusKm).toBe(basic.maxRadiusKm);
      const planCoverage = { nameAr: 'التجريبية', nameEn: 'Trial', maxRadiusKm: 7 };
      const revised = await plans.updatePlan(admin.id, basic.code, {
        plan: { ...basic, ...planCoverage },
        reason: 'Widen the trial radius',
      });
      const refreshed = await onboarding.get(provider.id);
      expect(refreshed.version).toBe(riding.version);
      expect(refreshed.data).toMatchObject({
        planCode: 'basic',
        planCoverage,
        matchingRadiusKm: 7,
        serviceAreaRadiusKm: 7,
        serviceAreaCountryCode: null,
      });
      await onboarding.patchStep(provider.id, 'LOCATION', {
        version: refreshed.version,
        serviceAreaRadiusKm: 20,
      });
      await plans.updatePlan(admin.id, basic.code, {
        plan: { ...revised, maxRadiusKm: 2 },
        reason: 'Reduce the trial radius',
      });
      expect((await onboarding.get(provider.id)).data).toMatchObject({
        matchingRadiusKm: 2,
        serviceAreaRadiusKm: 20,
      });
    } finally {
      await app.close();
    }
  });

  it('refreshes motorcycle coverage on the same draft when the admin grants and revokes a simulated plan', async () => {
    const app = await buildMarketplace();
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      APP_ENV: 'test',
      NODE_ENV: 'test',
    });
    try {
      const account = (name: string) =>
        db.user.create({
          data: {
            firstName: 'Simulation',
            lastName: name,
            email: name + '@example.test',
            status: 'ACTIVE',
            userRoles: { create: { role: { create: { name } } } },
          },
        });
      await db.platformSetting.create({
        data: {
          key: 'platform_supported_markets',
          value: [
            {
              countryCode: 'SY',
              enabled: true,
              displayNameKey: 'market.SY',
              defaultTimezone: 'Asia/Damascus',
            },
          ],
        },
      });
      const admin = await account('admin');
      const provider = await account('provider');
      const profile = await db.providerProfile.create({
        data: {
          userId: provider.id,
          displayName: 'Simulation Provider',
          initials: 'SP',
          status: 'DRAFT',
          serviceAreaCountryCode: 'SY',
          serviceAreaCity: 'Aleppo',
        },
      });
      const wizard = app.get(ProviderOnboardingWizardService);
      const sandbox = app.get(AnnualSandboxService);
      const draft = await wizard.get(provider.id);
      const riding = await wizard.patchStep(provider.id, 'EXPERIENCE', {
        version: draft.version,
        transportModes: ['MOTORCYCLE'],
      });
      const { plans } = await app.get(AnnualCatalogService).adminCatalog();
      const basic = plans.find((plan) => plan.code === 'basic')!;
      const pro = plans.find((plan) => plan.code === 'pro')!;
      expect(riding.data.matchingRadiusKm).toBe(basic.maxRadiusKm);
      expect(await sandbox.search(profile.id)).toMatchObject({ items: [{ id: profile.id }] });
      const simulated = await sandbox.change(admin.id, profile.id, {
        action: 'GRANT',
        planCode: pro.code,
        planVersion: pro.version,
        durationDays: 1,
        expectedVersion: 0,
        reason: 'Test the trial coverage during registration',
      });
      const upgraded = await wizard.get(provider.id);
      expect(upgraded.version).toBe(riding.version);
      expect(upgraded.editable).toBe(true);
      await expect(
        app.get(AnnualCatalogService).providerCatalog(provider.id),
      ).rejects.toMatchObject({
        status: 403,
      });
      expect(upgraded.data).toMatchObject({
        planCode: pro.code,
        planCoverage: { nameAr: pro.nameAr, nameEn: pro.nameEn, maxRadiusKm: pro.maxRadiusKm },
        matchingRadiusKm: pro.maxRadiusKm,
      });
      await sandbox.change(admin.id, profile.id, {
        action: 'REVERT',
        expectedVersion: simulated.version,
        reason: 'Restore the default trial plan',
      });
      expect((await wizard.get(provider.id)).data).toMatchObject({
        planCode: basic.code,
        matchingRadiusKm: basic.maxRadiusKm,
      });
    } finally {
      env.restore();
      await app.close();
    }
  });

  it('serves the admin tree and public DTOs, saves a pending specialty and persists the seeker request link', async () => {
    await run(['--apply']);
    const app = await buildMarketplace();
    try {
      const catalog = app.get(ServicesController);
      const { roots } = await app.get(AdminCatalogService).categoryTree();
      expect(roots.map((r) => [r.slug, r.children.map((c) => c.slug)])).toEqual(
        SERVICE_GROUPS.map((group) => [
          group.slug,
          SERVICE_SPECIALTIES.filter((leaf) => leaf.parentSlug === group.slug).map(
            (leaf) => leaf.slug,
          ),
        ]),
      );
      const { items } = await catalog.list();
      expect(items).toHaveLength(catalogSize);
      for (const root of roots) {
        expect(root).toMatchObject({ isLeaf: false, isActive: true, parentId: null });
        for (const child of root.children) {
          expect(child).toMatchObject({ isLeaf: true, isActive: true, parentId: root.id });
          expect(items).toContainEqual({
            id: child.id,
            slug: child.slug,
            labelAr: child.labelAr,
            labelEn: child.labelEn,
            icon: child.icon,
            sortOrder: child.sortOrder,
            parentId: root.id,
            isLeaf: true,
          });
        }
      }

      const seeker = await db.user.create({
        data: { firstName: 'Catalog', lastName: 'Seeker', email: 'seeker@example.test' },
      });
      const provider = await db.user.create({
        data: {
          firstName: 'Catalog',
          lastName: 'Provider',
          email: 'provider@example.test',
          providerProfile: { create: { displayName: 'Catalog Provider', initials: 'CP' } },
        },
      });
      const group = roots[0];
      const leaf = group.children[0];
      const onboarding = app.get(ProviderOnboardingWizardService);
      const draft = await onboarding.get(provider.id);
      const select = (id: string, version: number) =>
        onboarding.patchStep(provider.id, 'SPECIALTIES', {
          version,
          specialtyLeafIds: [id],
        });
      await expect(select(group.id, draft.version)).rejects.toMatchObject({ status: 400 });
      const saved = await select(leaf.id, draft.version);
      expect(saved.data.pendingSpecialtyIds).toContain(leaf.id);
      expect(await db.providerProfileServiceCategory.count()).toBe(0);

      const requests = app.get(RequestsService);
      const create = (categoryId: string) =>
        requests.create(seeker.id, {
          categoryId,
          scheduleType: 'ASAP',
          manualAddress: { line1: '1 Test Street', city: 'Jeddah', country: 'SA' },
        });
      await expect(create(group.id)).rejects.toMatchObject({ status: 400 });
      const job = await create(leaf.id);
      expect(job.category?.id).toBe(leaf.id);
      await expect(
        requests.update(seeker.id, job.id, { categoryId: group.id }),
      ).rejects.toMatchObject({ status: 400 });
      await db.serviceCategory.update({ where: { id: group.id }, data: { isActive: false } });
      expect((await catalog.list()).items.map((r) => r.id)).not.toContain(leaf.id);
      await expect(create(leaf.id)).rejects.toMatchObject({ status: 400 });
      await expect(select(group.children[1].id, saved.version)).rejects.toMatchObject({
        status: 400,
      });
      expect((await requests.detail(seeker.id, job.id)).category?.id).toBe(leaf.id);
    } finally {
      await app.close();
    }
  });
});
