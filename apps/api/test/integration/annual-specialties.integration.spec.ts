import type { PrismaClient } from '@homeservicemarketplace/database';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import type { AdminCategoryApplicationsService } from '../../src/modules/admin/category-applications/admin-category-applications.service';
import type { ProviderCategoriesService } from '../../src/modules/provider/categories/provider-categories.service';
import { acquireAdvisoryLocks, fixturePrefix, type HeldLock } from '../support/db-isolation';

const integration = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
const prefix = fixturePrefix('annual-specialties');
const provider = prefix + 'provider';
const owner = prefix + 'owner';
const admin = prefix + 'admin';
const a = prefix + 'first';
const b = prefix + 'second';
const c = prefix + 'third';
const assessment = {
  related: true,
  safe: true,
  confidence: 0.98,
  rationale: 'Complementary skills.',
};

integration('Annual specialty moderation', () => {
  let db: PrismaClient;
  let lock: HeldLock;
  let service: ProviderCategoriesService;
  let decisions: AdminCategoryApplicationsService;
  const evaluator = { evaluate: jest.fn().mockResolvedValue(assessment) };

  async function cleanup() {
    await db.providerProfile.deleteMany({ where: { id: provider } });
    await db.auditEvent.deleteMany({ where: { userId: { in: [owner, admin] } } });
    await db.user.deleteMany({ where: { id: { in: [owner, admin] } } });
    await db.serviceCategory.deleteMany({ where: { id: { in: [a, b, c] } } });
  }

  beforeAll(async () => {
    lock = await acquireAdvisoryLocks([{ resource: 'providerLifecycle', mode: 'shared' }]);
    const { prisma } = await import('@homeservicemarketplace/database');
    db = prisma;
    const client = { client: db } as PrismaService;
    const { TransactionRunner } =
      await import('../../src/infrastructure/prisma/transaction.runner');
    const { ProviderProfileRepository } =
      await import('../../src/infrastructure/persistence/bids/provider-profile.repository');
    const { ServiceCategoryRepository } =
      await import('../../src/infrastructure/persistence/services/service-category.repository');
    const { ProviderCategoryApplicationRepository } =
      await import('../../src/infrastructure/persistence/services/provider-category-application.repository');
    const { AuditEventRepository } =
      await import('../../src/infrastructure/persistence/iam/audit-event.repository');
    const { AuditService } = await import('../../src/modules/iam/audit/audit.service');
    const { AdminAuditService } = await import('../../src/modules/admin/admin-audit.service');
    const { ProviderCategoriesService } =
      await import('../../src/modules/provider/categories/provider-categories.service');
    const { AdminCategoryApplicationsService } =
      await import('../../src/modules/admin/category-applications/admin-category-applications.service');
    const applications = new ProviderCategoryApplicationRepository(client);
    const runner = new TransactionRunner(client);
    const audit = new AuditEventRepository(client);
    service = new ProviderCategoriesService(
      new ProviderProfileRepository(client),
      applications,
      new ServiceCategoryRepository(client),
      new AuditService(audit),
      runner,
      evaluator,
    );
    decisions = new AdminCategoryApplicationsService(
      applications,
      runner,
      new AdminAuditService(audit),
    );
    await cleanup();
    await db.user.createMany({
      data: [owner, admin].map((id) => ({
        id,
        email: id + '@example.test',
        firstName: 'Annual',
        lastName: id,
        status: 'ACTIVE' as const,
      })),
    });
    await db.serviceCategory.createMany({
      data: [a, b, c].map((id) => ({
        id,
        slug: id,
        labelAr: id,
        labelEn: id,
        icon: 'wrench',
      })),
    });
  }, 180000);
  afterAll(async () => {
    try {
      if (db) {
        await cleanup();
        await db.$disconnect();
      }
    } finally {
      await lock?.release();
    }
  });
  beforeEach(async () => {
    await db.providerProfile.deleteMany({ where: { id: provider } });
    await db.providerProfile.create({
      data: {
        id: provider,
        userId: owner,
        displayName: 'Annual test',
        initials: 'AT',
        serviceAreaCountryCode: 'SY',
        status: 'ACTIVE',
        verificationState: 'VERIFIED',
        standingState: 'GOOD',
      },
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const held = async () =>
    (
      await db.providerProfileServiceCategory.findMany({
        where: { providerProfileId: provider },
        orderBy: { serviceCategoryId: 'asc' },
      })
    ).map((row) => row.serviceCategoryId);

  it('reserves one Basic slot across concurrent applications, with no AI call', async () => {
    const attempts = await Promise.allSettled(
      [a, b].map((categoryId) => service.apply(owner, { categoryId })),
    );
    expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.find((attempt) => attempt.status === 'rejected')).toMatchObject({
      reason: { status: 409 },
    });
    expect(evaluator.evaluate).not.toHaveBeenCalled();
    const current = await service.listMine(owner, {});
    expect(current.rules).toEqual({
      maxSpecialties: 1,
      specialtyApprovalMode: 'admin_low_priority',
    });
    const queue = await decisions.list({ queue: 'annual', limit: 100 });
    expect(queue.items.find((row) => row.id === current.items[0].id)?.specialty).toMatchObject({
      queuePriority: 'low',
    });
    expect(await held()).toEqual([]);
  });

  it('keeps the previous skill on rejection and replaces it atomically at approval', async () => {
    await db.providerProfileServiceCategory.create({
      data: { providerProfileId: provider, serviceCategoryId: a },
    });
    await db.providerProfile.update({
      where: { id: provider },
      data: { primaryServiceCategoryId: a },
    });
    const submit = () => service.apply(owner, { categoryId: b, replacesCategoryId: a });
    const rejected = await submit();
    await decisions.review(admin, rejected.application.id, { action: 'REJECT' });
    expect(await held()).toEqual([a]);
    const pending = await submit();
    expect(await held()).toEqual([a]);
    const approved = await decisions.review(admin, pending.application.id, { action: 'APPROVE' });
    expect(approved.specialty?.reviewedByAdminId).toBe(admin);
    expect(await held()).toEqual([b]);
    expect(
      (await db.providerProfile.findUniqueOrThrow({ where: { id: provider } }))
        .primaryServiceCategoryId,
    ).toBe(b);
    await expect(
      decisions.review(admin, pending.application.id, { action: 'REJECT' }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('rechecks the plan during concurrent approvals of older applications', async () => {
    const pending = await Promise.all(
      [a, b].map((serviceCategoryId) =>
        db.providerCategoryApplication.create({
          data: { providerProfileId: provider, serviceCategoryId },
        }),
      ),
    );
    const attempts = await Promise.allSettled(
      pending.map((item) => decisions.review(admin, item.id, { action: 'APPROVE' })),
    );
    expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(1);
    expect(await held()).toHaveLength(1);
  });

  it('grants a compatible trade and escalates low confidence under the paid plan policy', async () => {
    // Resolve the real paid catalogue rules, isolating this test from ledger fixtures.
    const resolver = await import('../../src/modules/annual-plans/annual-plan-resolver');
    const plan = await resolver.readAnnualPlan(db, 'pro');
    jest.spyOn(resolver, 'resolveAnnualPlan').mockResolvedValue(plan);
    await db.providerProfileServiceCategory.create({
      data: { providerProfileId: provider, serviceCategoryId: a },
    });
    const auto = await service.apply(owner, { categoryId: b });
    expect(auto.application.specialty?.decision).toBe('approved_auto_ai');
    expect(await held()).toEqual([a, b]);
    evaluator.evaluate.mockResolvedValueOnce({ ...assessment, confidence: 0.1 });
    const manual = await service.apply(owner, { categoryId: c });
    expect(manual.application.specialty?.decision).toBe('pending_admin_low_priority');
    expect(await held()).toEqual([a, b]);
    const queue = await decisions.list({ queue: 'ai', limit: 100 });
    expect(
      queue.items.find((row) => row.id === manual.application.id)?.specialty?.aiConfidence,
    ).toBe(0.1);
  });
});
