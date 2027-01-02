import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Test, type TestingModule } from '@nestjs/testing';
import sharp from 'sharp';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';
import { annualPaymentProviders } from '../support/annual-payments.fixture';
import {
  readAnnualPlan,
  resolveAnnualPlan,
} from '../../src/modules/annual-plans/annual-plan-resolver';
import { ShamCashReceiptService } from '../../src/modules/annual-plans/shamcash-receipt.service';
import { AnnualSandboxService } from '../../src/modules/annual-plans/annual-sandbox.service';
import { ShamCashService } from '../../src/modules/annual-plans/shamcash.service';
import { RealtimeEventsPublisher } from '../../src/modules/realtime/realtime-events.publisher';

// Synthetic transfers in a separate migrated database. The scanner is the only
// external evidence component simulated here. Private storage and ledger are real.
const dbDescribe = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
dbDescribe('Annual ShamCash submissions and ledger periods', () => {
  let h: IsolatedDatabase;
  let root: string;
  let moduleRef: TestingModule;
  let service: ShamCashService;
  let gatewayVersion: number;
  let receipts: ShamCashReceiptService;
  const owner = 'annual-owner';
  const reviewer = 'annual-reviewer';
  const recorder = 'annual-recorder';
  const profile = 'annual-provider';
  const publishToRoom = jest.fn();

  beforeAll(async () => {
    h = await createIsolatedDatabase('annual_cash');
    root = await mkdtemp(join(tmpdir(), 'annual-cash-'));
    moduleRef = await Test.createTestingModule({
      providers: [
        ...annualPaymentProviders(h.prisma, root),
        { provide: RealtimeEventsPublisher, useValue: { publishToRoom } },
      ],
    }).compile();
    service = moduleRef.get(ShamCashService);
    receipts = moduleRef.get(ShamCashReceiptService);
    for (const name of ['admin', 'provider']) {
      await h.prisma.role.upsert({ where: { name }, create: { name }, update: {} });
    }
    for (const id of [owner, reviewer, recorder]) {
      await h.prisma.user.create({
        data: {
          id,
          email: id + '@example.invalid',
          firstName: 'Test',
          lastName: 'Annual',
          status: 'ACTIVE',
          userRoles: { create: { role: { connect: { name: 'admin' } } } },
        },
      });
    }
    await h.prisma.userRole.create({
      data: { user: { connect: { id: owner } }, role: { connect: { name: 'provider' } } },
    });
    await h.prisma.providerProfile.create({
      data: {
        id: profile,
        userId: owner,
        initials: 'TS',
        displayName: 'Test',
        status: 'ACTIVE',
        serviceAreaCountry: 'Syria',
        serviceAreaCountryCode: 'SY',
      },
    });
    gatewayVersion =
      (await h.prisma.shamCashGatewayConfig.findUniqueOrThrow({ where: { id: 'shamcash' } }))
        .version + 1;
    await h.prisma.shamCashGatewayConfig.update({
      where: { id: 'shamcash' },
      data: {
        version: gatewayVersion,
        value: {
          version: gatewayVersion,
          enabled: true,
          recipientLabel: 'Example',
          qrImageUrl: 'https://example.invalid/receipt.png',
          instructionsAr: '',
          instructionsEn: '',
        },
      },
    });
  }, 120000);
  afterAll(async () => {
    await moduleRef?.close();
    await h?.dispose();
    if (root) await rm(root, { recursive: true, force: true });
  }, 30000);

  async function expectSimulationBlocked() {
    const sandbox = moduleRef.get(AnnualSandboxService);
    expect((await sandbox.detail(profile)).blocked).toBe(true);
    await expect(
      sandbox.change(reviewer, profile, {
        action: 'GRANT',
        planCode: 'business',
        planVersion: (await readAnnualPlan(h.prisma, 'business')).version,
        durationDays: 7,
        expectedVersion: 0,
        reason: 'Test payment isolation',
      }),
    ).rejects.toMatchObject({ status: 409, details: { reason: 'PAYMENT_IN_PROGRESS' } });
    expect(await h.prisma.annualPlanSimulation.count()).toBe(0);
  }

  async function submit(planCode: 'pro' | 'pro_plus', sequence: number) {
    const plan = await readAnnualPlan(h.prisma, planCode);
    const buffer = await sharp({
      create: { width: 24, height: 24, channels: 3, background: { r: sequence, g: 110, b: 30 } },
    })
      .png()
      .toBuffer();
    const transactionRef = 'SYNTHETIC-' + sequence;
    const result = await service.submit(
      owner,
      {
        planCode,
        planVersion: String(plan.version),
        gatewayVersion: String(gatewayVersion),
        transactionRef,
      },
      { mimetype: 'image/png', originalname: 'proof.png', buffer },
    );
    return { ...result, buffer, transfer: { transactionRef, amountSyp: plan.annualPriceSyp } };
  }
  async function approve(input: Awaited<ReturnType<typeof submit>>) {
    await service.settlement(recorder, input.id, input.transfer);
    await receipts.inspect(reviewer, input.id);
    return service.decide(reviewer, input.id, { decision: 'approve' });
  }

  it('keeps proof private, rejects self-review and replay, and activates only once after independent settlement', async () => {
    publishToRoom.mockClear();
    await expect(
      service.submit(
        owner,
        {
          planCode: 'pro',
          planVersion: '1',
          gatewayVersion: String(gatewayVersion),
          transactionRef: 'STALE',
        },
        undefined,
      ),
    ).rejects.toMatchObject({ details: { reason: 'STALE_TERMS' } });
    const attempts = await Promise.allSettled([submit('pro', 1), submit('pro', 1)]);
    const [submitted] = attempts.filter((r) => r.status === 'fulfilled');
    if (!submitted) throw (attempts[0] as PromiseRejectedResult).reason;
    expect(attempts.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(publishToRoom.mock.calls).toEqual([
      ['admin', 'annual.payments.changed', { countChanged: true }],
    ]);
    const { id, transfer, buffer } = submitted.value;
    await expectSimulationBlocked();
    expect((await service.history(owner)).current).toBeNull();
    expect((await service.queue(owner)).proofs).toHaveLength(0);
    const [proof] = (await service.queue(reviewer)).proofs;
    expect(proof).not.toHaveProperty('indicativeSypShown');
    expect(proof).not.toHaveProperty('amountUsd');
    expect(proof).toMatchObject({
      id,
      amountSyp: 1_000_000,
      status: 'pending_review',
    });
    await expect(receipts.inspect(owner, id)).rejects.toMatchObject({ status: 404 });
    await expect(service.settlement(owner, id, transfer)).rejects.toMatchObject({ status: 403 });
    await expect(
      service.settlement(recorder, id, { transactionRef: transfer.transactionRef, amountUsd: 80 }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      service.settlement(recorder, id, { ...transfer, amountSyp: 1 }),
    ).rejects.toMatchObject({ status: 409 });
    await service.settlement(recorder, id, transfer);
    expect((await receipts.inspect(recorder, id)).bytes).toEqual(buffer);
    await expect(service.decide(recorder, id, { decision: 'approve' })).rejects.toMatchObject({
      status: 409,
    });
    await expect(service.decide(reviewer, id, { decision: 'approve' })).rejects.toMatchObject({
      details: { reason: 'INSPECTION_REQUIRED' },
    });
    expect((await receipts.inspect(reviewer, id)).bytes).toEqual(buffer);
    await service.decide(reviewer, id, {
      decision: 'reject',
      adminNote: 'Unreadable transfer date',
    });
    const rejected = await service.history(owner);
    expect(rejected.proofs[0]).toMatchObject({
      status: 'rejected',
      adminNote: 'Unreadable transfer date',
    });
    expect(rejected.current).toBeNull();
    const second = await submit('pro', 1);
    await service.settlement(recorder, second.id, second.transfer);
    await receipts.inspect(reviewer, second.id);
    const decisions = await Promise.allSettled(
      [0, 1].map(() => service.decide(reviewer, second.id, { decision: 'approve' })),
    );
    if (decisions.every((r) => r.status === 'rejected')) throw decisions[0].reason;
    expect(decisions.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    // Two accepted submissions, two settlements, one rejection and one approval.
    // Failed and concurrent duplicate writes must never produce a hint.
    expect(publishToRoom.mock.calls).toEqual(
      [true, false, true, true, false, true].map((countChanged) => [
        'admin',
        'annual.payments.changed',
        { countChanged },
      ]),
    );
    expect(await h.prisma.providerProfile.findUnique({ where: { id: profile } })).toMatchObject({
      annualEnrolled: true,
    });
    expect(await h.prisma.moneyPaymentConfirmation.count()).toBe(1);
    const entries = await h.prisma.ledgerEntry.findMany({
      orderBy: { side: 'asc' },
      include: { account: true },
    });
    expect(entries).toHaveLength(2);
    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          side: 'DEBIT',
          currency: 'SYP',
          amountMinor: 100_000_000n,
          account: expect.objectContaining({ key: 'annual:shamcash:syp' }),
        }),
        expect.objectContaining({
          side: 'CREDIT',
          currency: 'SYP',
          amountMinor: 100_000_000n,
          account: expect.objectContaining({ key: 'annual:subscription:syp' }),
        }),
      ]),
    );
    expect(await h.prisma.subscriptionPeriod.count()).toBe(1);
    await expectSimulationBlocked();
    expect((await resolveAnnualPlan(h.prisma, profile)).code).toBe('pro');
    await expect(submit('pro', 1)).rejects.toMatchObject({
      details: { reason: 'DUPLICATE_PROOF' },
    });
    const current = (await service.history(owner)).current!;
    await service.returnToBasic(owner, { subscriptionId: current.subscriptionId });
    expect((await resolveAnnualPlan(h.prisma, profile)).code).toBe('basic');
  }, 30000);

  it('requires separate staff grants, inspection and a live session even after reassignment', async () => {
    const db = h.prisma;
    async function worker(name: 'accountant' | 'finance_manager') {
      const id = 'staff-finance-' + name;
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 600000);
      await db.user.create({
        data: {
          id,
          firstName: 'Synthetic',
          lastName: 'Staff',
          status: 'ACTIVE',
          email: id + '@example.invalid',
          emailVerifiedAt: now,
          staffAccount: { create: { acceptedAt: now, invitationExpiresAt: expiresAt } },
        },
      });
      await db.userRole.create({
        data: { user: { connect: { id } }, role: { connect: { name } } },
      });
      const session = await db.session.create({
        data: {
          userId: id,
          familyId: id,
          currentJti: id,
          tokenHash: id,
          ipAddress: '127.0.0.1',
          userAgent: 'test',
          clientKind: 'WEB',
          expiresAt,
        },
      });
      return { id, sessionId: session.id, jti: id, roles: [name] };
    }
    const a = await worker('accountant');
    const b = await worker('finance_manager');
    const { id, buffer, transfer } = await submit('pro', 17);
    const reason = 'Confirmed from company statement';
    const statement = {
      ...transfer,
      paidAt: new Date(Date.now() - 60000).toISOString(),
      companyAccountVerified: true,
    };
    const decide = (worker: typeof a) =>
      service.decide(worker.id, id, { decision: 'approve' }, { worker, reason });
    await expect(service.staffSettlement(b, id, statement, reason)).rejects.toMatchObject({
      status: 403,
    });
    await expect(receipts.inspectStaff(b, id)).rejects.toMatchObject({ status: 404 });
    await service.staffSettlement(a, id, statement, reason);
    await expect(decide(a)).rejects.toMatchObject({ status: 403 });
    await expect(decide(b)).rejects.toMatchObject({ status: 409 });
    await expect(receipts.inspectStaff(a, id)).rejects.toMatchObject({ status: 403 });
    const manager = await db.role.findUniqueOrThrow({ where: { name: 'finance_manager' } });
    await db.userRole.updateMany({ where: { userId: a.id }, data: { roleId: manager.id } });
    await expect(receipts.inspectStaff({ ...a, roles: b.roles }, id)).rejects.toMatchObject({
      status: 404,
    });
    expect((await receipts.inspectStaff(b, id)).bytes).toEqual(buffer);
    const result = await Promise.allSettled([decide(b), decide(b)]);
    expect(result.filter((entry) => entry.status === 'fulfilled')).toHaveLength(1);
    expect(
      await db.moneyManualReviewDecision.count({
        where: { paymentIntentId: id, reviewerUserId: b.id },
      }),
    ).toBe(1);
    await db.session.update({ where: { id: b.sessionId }, data: { revokedAt: new Date() } });
    await expect(receipts.inspectStaff(b, id)).rejects.toMatchObject({ status: 401 });
    const current = (await service.history(owner)).current!;
    await service.returnToBasic(owner, { subscriptionId: current.subscriptionId });
  }, 30000);

  it('upgrades immediately and preserves the prepaid term through a queued paid downgrade', async () => {
    await approve(await submit('pro', 2));
    await approve(await submit('pro_plus', 3));
    expect((await resolveAnnualPlan(h.prisma, profile)).code).toBe('pro_plus');
    await approve(await submit('pro', 4));
    const { current, next } = await service.history(owner);
    expect(current?.planCode).toBe('pro_plus');
    expect(next?.planCode).toBe('pro');
    expect(next?.startsAt).toEqual(current?.expiresAt);
    expect((await resolveAnnualPlan(h.prisma, profile, current!.expiresAt)).code).toBe('pro');
    expect((await resolveAnnualPlan(h.prisma, profile, next!.expiresAt)).code).toBe('basic');
    await expect(submit('pro', 5)).rejects.toMatchObject({
      details: { reason: 'ALREADY_SCHEDULED' },
    });
  }, 30000);

  it('isolates private evidence across deployments and permits local rejection during a sales pause', async () => {
    // Only the deployment label changes. PostgreSQL, fake transfers and
    // restricted storage remain inside the isolated test fixture throughout.
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      APP_ENV: 'prod',
      MONEY_ANNUAL_SHAMCASH_LIVE_ENABLED: 'true',
    });
    try {
      const { id, transfer } = await submit('pro', 9);
      const rejection = { decision: 'reject', adminNote: 'Unconfirmed test transfer' };
      await receipts.inspect(reviewer, id);
      await service.settlement(recorder, id, transfer);
      process.env.APP_ENV = 'staging';
      const history = await service.history(owner);
      expect(history).toMatchObject({ blockedByOtherEnvironment: true, paymentMode: 'SANDBOX' });
      expect(history.proofs.some((proof) => proof.id === id)).toBe(false);
      expect((await service.queue(reviewer)).proofs.some((proof) => proof.id === id)).toBe(false);
      await expect(receipts.inspect(reviewer, id)).rejects.toMatchObject({ status: 404 });
      await expect(service.settlement(recorder, id, transfer)).rejects.toMatchObject({
        status: 404,
      });
      await expect(service.decide(reviewer, id, rejection)).rejects.toMatchObject({ status: 404 });
      await expect(service.decide(reviewer, id, { decision: 'approve' })).rejects.toMatchObject({
        status: 404,
      });
      await expect(submit('pro', 10)).rejects.toMatchObject({
        status: 409,
        details: { reason: 'PENDING_OTHER_ENVIRONMENT' },
      });
      process.env.APP_ENV = 'prod';
      process.env.MONEY_ANNUAL_SHAMCASH_LIVE_ENABLED = 'false';
      expect(await service.history(owner)).toMatchObject({
        blockedByOtherEnvironment: false,
        paymentMode: 'DISABLED',
        proofs: [{ id, status: 'pending_review' }],
      });
      await expect(service.decide(reviewer, id, { decision: 'approve' })).rejects.toMatchObject({
        status: 403,
        details: { reason: 'PAYMENT_MODE_UNAVAILABLE' },
      });
      await expect(service.decide(reviewer, id, rejection)).resolves.toEqual({
        id,
        status: 'rejected',
      });
      process.env.APP_ENV = 'staging';
      expect((await service.history(owner)).blockedByOtherEnvironment).toBe(false);
    } finally {
      env.restore();
    }
  }, 30000);
});
