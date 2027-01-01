import { randomUUID } from 'node:crypto';
import type {
  AuthOtpChannel,
  StaffDirectory,
  StaffMember,
} from '@homeservicemarketplace/contracts';
import type { Prisma } from '@homeservicemarketplace/database';
import { AUTH_OTP_CHANNEL_SETTING } from '../../src/infrastructure/auth-channel/auth-channel.service';
import { OtpDeliveryService } from '../../src/infrastructure/auth-channel/otp-delivery.service';
import { disputeHttpApp, httpSession, type DisputeHttpApp } from '../support/dispute-http-app';

const enabled = process.env.RUN_DB_INTEGRATION === '1' && process.env.RUN_REDIS_INTEGRATION === '1';
const suite = enabled ? describe : describe.skip;
const team = '/v1/admin/team';
const reason = 'Assign catalog duties';
const key = AUTH_OTP_CHANNEL_SETTING;
const mobile = '+963944123456';

suite('Staff sign-in on the configured channel with real HTTP, PostgreSQL and Redis', () => {
  jest.setTimeout(180_000);
  let h: DisputeHttpApp;
  let owner: ReturnType<typeof httpSession>;
  let previous: { value: Prisma.JsonValue } | null | undefined;
  const recipients = new Set<string>();
  const sent: string[] = [];

  async function select(otpChannel: AuthOtpChannel) {
    await h.fixture.db.platformSetting.upsert({
      where: { key },
      create: { key, value: otpChannel },
      update: { value: otpChannel },
    });
    const result = await owner.request<StaffDirectory>(team);
    expect(result.status).toBe(200);
    expect(result.body.otpChannel).toBe(otpChannel);
  }

  beforeAll(async () => {
    const database = new URL(process.env.DATABASE_URL!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname))
      throw new Error('Staff channel tests require disposable local services.');
    h = await disputeHttpApp({
      primaryAdmin: 'reviewer',
      isolateRateLimits: true,
      emailAuthentication: false,
      whatsapp: {
        isConfigured: () => true,
        sendCode: async (target, code) => {
          if (target !== mobile) throw new Error('Unexpected WhatsApp recipient');
          sent.push(code);
          return { provider: 'greenapi', messageId: 'staff-test-' + sent.length };
        },
      },
    });
    previous = await h.fixture.db.platformSetting.findUnique({
      where: { key },
      select: { value: true },
    });
    owner = await httpSession(h).login(h.fixture.users.reviewer);
  });

  afterAll(async () => {
    if (!h) return;
    try {
      const { db } = h.fixture;
      if (previous)
        await db.platformSetting.update({
          where: { key },
          data: { value: previous.value as Prisma.InputJsonValue },
        });
      else if (previous === null) await db.platformSetting.deleteMany({ where: { key } });
      const where = { email: { in: [...recipients] } };
      const users = await db.user.findMany({ where, select: { id: true } });
      const owned = { userId: { in: users.map(({ id }) => id) } };
      await db.auditEvent.deleteMany({ where: owned });
      await db.emailDelivery.deleteMany({ where: owned });
      await db.user.deleteMany({ where });
    } finally {
      await h.dispose();
    }
  });

  function employee() {
    const id = 'it-staff-channel-' + randomUUID();
    h.enrol(id);
    recipients.add(id + '@example.test');
    return id;
  }
  function invite(local: string, extra: Record<string, unknown> = {}) {
    return owner.request<{ member: StaffMember }>(team + '/invite', {
      method: 'POST',
      body: {
        firstName: 'ليلى',
        lastName: 'سالم',
        email: local + '@example.test',
        roles: ['admin_assistant'],
        reason,
        ...extra,
      },
    });
  }

  it('distinguishes owner email, phone conflicts and changed settings without granting access', async () => {
    const local = employee();
    await select('email');
    const result = await invite(local, {
      email: h.fixture.users.reviewer.toUpperCase() + '@example.test',
    });
    expect(result).toMatchObject({ status: 409, body: { error: { code: 'STAFF_EMAIL_IN_USE' } } });
    await select('whatsapp');
    expect(await invite(local, { expectedChannel: 'email' })).toMatchObject({
      status: 409,
      body: { error: { code: 'AUTH_CHANNEL_CHANGED' } },
    });
    expect(await invite(local)).toMatchObject({
      status: 400,
      body: { error: { code: 'STAFF_PHONE_REQUIRED' } },
    });
    expect(
      await h.fixture.db.user.findUnique({ where: { email: local + '@example.test' } }),
    ).toBeNull();
    const phoneNumber = '+963944123457';
    expect((await invite(local, { phoneNumber })).status).toBe(201);
    const duplicate = await invite(employee(), { phoneNumber: '00963 944 123 457' });
    expect(duplicate).toMatchObject({
      status: 409,
      body: { error: { code: 'STAFF_PHONE_IN_USE' } },
    });
    expect(JSON.stringify(duplicate.body)).not.toContain(phoneNumber);
  });

  it('accepts WhatsApp proof, rejects wrong-channel login and verifies work email only after a switch', async () => {
    const local = employee();
    await select('whatsapp');
    const response = await invite(local, {
      phoneNumber: '٠٠٩٦٣ ٩٤٤ ١٢٣ ٤٥٦',
      expectedChannel: 'whatsapp',
    });
    expect(response.status).toBe(201);
    const { member } = response.body;
    expect(member).toMatchObject({ phoneNumber: mobile, status: 'INVITED' });
    const { db } = h.fixture;
    const where = { id: member.id };
    const contact = () =>
      db.user.findUniqueOrThrow({
        where,
        select: { emailVerifiedAt: true, phoneVerifiedAt: true },
      });
    expect(await contact()).toEqual({ emailVerifiedAt: null, phoneVerifiedAt: null });
    const visitor = httpSession(h);
    const start = (body: { email: string } | { phoneNumber: string }) =>
      visitor.request<{ challengeId: string }>('/v1/auth/login', { method: 'POST', body });
    expect((await start({ email: member.email })).status).toBe(200);
    expect(await db.verificationToken.count({ where: { userId: member.id } })).toBe(0);
    const dispatch = jest.spyOn(h.app.get(OtpDeliveryService), 'dispatch');
    try {
      const challenge = await start({ phoneNumber: mobile });
      expect(challenge.status).toBe(200);
      await Promise.all(dispatch.mock.results.map((result) => result.value));
      expect(sent).toHaveLength(1);
      const verify = await visitor.request('/v1/auth/verify-otp', {
        method: 'POST',
        body: { challengeId: challenge.body.challengeId, code: sent[0] },
      });
      expect(verify.status).toBe(200);
    } finally {
      dispatch.mockRestore();
    }
    expect(await contact()).toEqual({ emailVerifiedAt: null, phoneVerifiedAt: expect.any(Date) });
    expect((await visitor.request('/v1/auth/session')).body).toMatchObject({
      id: member.id,
      roles: ['admin_assistant'],
    });
    expect((await visitor.request('/v1/auth/refresh', { method: 'POST' })).status).toBe(200);
    expect((await visitor.request('/v1/staff/work?area=catalog')).status).toBe(200);
    expect((await visitor.request(team)).status).toBe(403);
    await select('email');
    const employeeSession = await httpSession(h).login(local);
    expect((await employeeSession.request('/v1/auth/session')).body).toMatchObject({
      id: member.id,
    });
    expect(await contact()).toEqual({
      emailVerifiedAt: expect.any(Date),
      phoneVerifiedAt: expect.any(Date),
    });
    const directory = (await owner.request<StaffDirectory>(team)).body;
    const events = directory.audit.filter((event) => event.targetId === member.id);
    expect(events.filter((event) => event.action === 'accept_invite')).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain(mobile);
  });

  it('rejects a previously issued code after a change of policy without accepting the invitation', async () => {
    const local = employee();
    await select('email');
    const { member } = (await invite(local, { phoneNumber: '+963944123460' })).body;
    const visitor = httpSession(h);
    const start = await visitor.request<{ challengeId: string }>('/v1/auth/login', {
      method: 'POST',
      body: { email: member.email },
    });
    const code = await h.otp(member.email);
    await select('whatsapp');
    const result = await visitor.request('/v1/auth/verify-otp', {
      method: 'POST',
      body: { challengeId: start.body.challengeId, code },
    });
    expect(result).toMatchObject({ status: 400, body: { error: { code: 'AUTH_OTP_INVALID' } } });
    const where = { userId: member.id };
    expect((await h.fixture.db.staffAccount.findUniqueOrThrow({ where })).acceptedAt).toBeNull();
    expect(await h.fixture.db.session.count({ where })).toBe(0);
  });

  it('adds a missing number once and revokes existing sessions without verifying the new contact', async () => {
    const local = employee();
    await select('email');
    const { member } = (await invite(local)).body;
    const session = await httpSession(h).login(local);
    const active = (await owner.request<StaffDirectory>(team)).body.members.find(
      (row) => row.id === member.id,
    )!;
    const add = (expectedVersion: number, phoneNumber: string) =>
      owner.request<{ member: StaffMember }>(team + '/' + member.id, {
        method: 'POST',
        body: { action: 'add_phone', expectedVersion, phoneNumber, reason },
      });
    const phoneNumber = '+963944123458';
    expect((await add(member.version, phoneNumber)).status).toBe(409);
    const taken = '+963944123461';
    expect((await invite(employee(), { phoneNumber: taken })).status).toBe(201);
    expect(await add(active.version, taken)).toMatchObject({
      status: 409,
      body: { error: { code: 'STAFF_PHONE_IN_USE' } },
    });
    expect((await session.request('/v1/auth/session')).status).toBe(200);
    const result = await add(active.version, phoneNumber);
    expect(result.status).toBe(200);
    expect(result.body.member).toMatchObject({ phoneNumber, activeSessions: 0, status: 'ACTIVE' });
    expect((await session.request('/v1/auth/session')).status).toBe(401);
    expect((await add(result.body.member.version, '+963944123459')).status).toBe(409);
    const row = await h.fixture.db.user.findUniqueOrThrow({ where: { id: member.id } });
    expect(row).toMatchObject({
      phoneNumber,
      phoneVerifiedAt: null,
      emailVerifiedAt: expect.any(Date),
    });
  });
});
