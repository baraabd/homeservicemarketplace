import { type PrismaClient } from '@homeservicemarketplace/database';
import type { AppConfigService } from '../../src/config/app-config.service';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { ProgramEngine } from '../../src/modules/programs/program-engine';
import { ProgramsService } from '../../src/modules/programs/programs.service';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';

const gated = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
const reason = 'Reviewed by primary operator';
const area = { governorate: 'حلب', area: 'الحمدانية' };
const admin = 'chief';
gated('BAmrak campaign rights and concurrent minting on PostgreSQL', () => {
  let db: IsolatedDatabase;
  let prisma: PrismaClient;
  let service: ProgramsService;
  let engine: ProgramEngine;
  const createUser = async (id: string, role = 'provider') => {
    await prisma.user.create({
      data: {
        id,
        firstName: 'Test',
        lastName: id,
        email: id + '@example.test',
        emailVerifiedAt: new Date(),
        status: 'ACTIVE',
        userRoles: {
          create: { role: { connectOrCreate: { where: { name: role }, create: { name: role } } } },
        },
      },
    });
  };
  const approve = async (userId: string) => {
    await prisma.providerProfile.create({
      data: {
        userId,
        id: 'profile-' + userId,
        initials: 'SY',
        displayName: userId,
        serviceAreaCountryCode: 'SY',
        status: 'ACTIVE',
        standingState: 'GOOD',
        verificationState: 'VERIFIED',
        reviewedAt: new Date(),
        workAccessGrants: { create: { reason: 'Verified by test', source: 'VERIFIED_DOCUMENTS' } },
      },
    });
  };
  const complete = async (seekerUserId: string, user: string) => {
    const providerId = 'profile-' + user;
    const request = await prisma.serviceRequest.create({
      data: { seekerUserId, scheduleType: 'ASAP', addressSnapshot: {} },
    });
    const bid = await prisma.bid.create({
      data: {
        requestId: request.id,
        providerId,
        amount: 250,
        currency: 'SYP',
        pricingType: 'FIXED',
      },
    });
    return prisma.booking.create({
      data: {
        seekerUserId,
        providerId,
        requestId: request.id,
        bidId: bid.id,
        status: 'COMPLETED',
        priceAmount: 250,
        currency: 'SYP',
      },
    });
  };
  beforeAll(async () => {
    db = await createIsolatedDatabase('provider_programs');
    prisma = db.prisma;
    const client = { client: prisma } as PrismaService;
    const config = {
      get: (key: string) => (key === 'PRIMARY_ADMIN_USER_ID' ? admin : undefined),
    } as AppConfigService;
    engine = new ProgramEngine(client, config);
    service = new ProgramsService(client, config, engine);
    await createUser(admin, 'admin');
    await createUser('secondary', 'admin');
  }, 120_000);
  afterAll(async () => db?.dispose(), 30_000);
  it('protects settings, qualifies only independent completed bookings and serializes grants', async () => {
    const initial = (await service.offer()).settings;
    expect(initial.foundersEnabled).toBe(false);
    const patch = {
      ...initial,
      reason,
      founderLimit: 1,
      foundersEnabled: true,
      ambassadorsEnabled: true,
      referralsEnabled: true,
      milestoneCount: 1,
    };
    await expect(service.settings('secondary', patch)).rejects.toMatchObject({ status: 403 });
    await service.settings(admin, patch);
    await expect(service.settings(admin, patch)).rejects.toMatchObject({ status: 409 });
    await createUser('mentor');
    await approve('mentor');
    await createUser('other');
    await approve('other');
    await Promise.all([engine.run(), engine.run()]);
    expect((await service.offer()).founderCount).toBe(1);
    const founder = await prisma.programReward.findFirstOrThrow({ where: { kind: 'FOUNDER' } });
    expect(founder.days).toBeGreaterThanOrEqual(89);
    await service.apply('mentor', area);
    const record = await prisma.programAmbassador.findFirstOrThrow();
    await service.editAmbassador(admin, record.id, { ...area, reason, status: 'ACTIVE' });
    const [first, second] = await Promise.all([service.mine('mentor'), service.mine('mentor')]);
    expect(first.code).toMatch(/^Y[0-9]{2}[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
    expect(first.code).toBe(second.code);
    const alias = await prisma.programCode.findUniqueOrThrow({
      where: { providerProfileId: 'profile-mentor' },
    });
    expect(alias.publicCode).toBe(first.code);
    expect(alias.code).toMatch(/^[0-9A-F]{12}$/);
    await expect(service.claim('mentor', { code: alias.code })).rejects.toMatchObject({
      status: 409,
    });
    const invite = { code: first.code?.toLowerCase().replace(/^(.{3})/, '$1 - ') };
    await expect(service.claim('mentor', invite)).rejects.toMatchObject({ status: 409 });
    await createUser('newcomer');
    await Promise.all([service.claim('newcomer', invite), service.claim('newcomer', invite)]);
    await expect(
      service.claim('newcomer', { code: (await service.mine('other')).code }),
    ).rejects.toMatchObject({ status: 409 });
    await approve('newcomer');
    await complete('mentor', 'newcomer');
    await engine.run();
    expect((await service.mine('mentor')).referrals).toEqual({
      pending: 1,
      qualified: 0,
      rejected: 0,
    });
    await createUser('client', 'customer');
    const job = await complete('client', 'newcomer');
    await Promise.all([engine.run(), engine.run()]);
    const referral = await prisma.programReferral.findFirstOrThrow();
    expect(referral).toMatchObject({ status: 'QUALIFIED', bookingId: job.id });
    const pending = await service.report(admin, { tab: 'rewards', status: 'PENDING' });
    expect(pending.total).toBe(3);
    expect(pending.rows.every((row) => row.bookingId === job.id)).toBe(true);
    const id = pending.rows.find((row) => row.reward?.kind === 'REFERRAL')!.id;
    const grant = () => service.decide(admin, id, { status: 'GRANTED', reason });
    const dispute = await prisma.dispute.create({
      data: { bookingId: job.id, openedById: 'client', reason: 'Disputed', status: 'OPEN' },
    });
    await expect(grant()).rejects.toMatchObject({ status: 409 });
    await prisma.dispute.update({ where: { id: dispute.id }, data: { status: 'CANCELLED' } });
    const result = await Promise.allSettled([grant(), grant()]);
    expect(result.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const weekly = await service.report(admin, { tab: 'ambassadors', q: 'mentor' });
    expect(weekly.rows[0].ambassador?.weeklyQualified).toBe(1);
    const member = await service.mine('mentor');
    expect(JSON.stringify(member)).not.toContain('newcomer');
    expect(member.rewards.find((r) => r.id === id)).toMatchObject({ status: 'GRANTED', days: 15 });
    await service.reject(admin, referral.id, { reason });
    expect(
      await prisma.programReward.count({ where: { referralId: referral.id, status: 'REVOKED' } }),
    ).toBe(3);
    await service.decide(admin, founder.id, { status: 'REVOKED', reason });
    await engine.run();
    expect((await service.offer()).founderCount).toBe(1);
    expect(await prisma.programReward.count({ where: { status: 'GRANTED' } })).toBe(0);
    expect(await prisma.auditEvent.count({ where: { userId: admin } })).toBeGreaterThanOrEqual(5);
  }, 90000);
});
