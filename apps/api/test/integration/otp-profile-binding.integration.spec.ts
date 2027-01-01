import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, type TestingModule } from '@nestjs/testing';
import { AppConfigService } from '../../src/config/app-config.service';
import { envSchema, type AppEnv } from '../../src/config/env.schema';
import { MailPort, type MailMessage } from '../../src/infrastructure/mail/mail.port';
import { AuthChannelService } from '../../src/infrastructure/auth-channel/auth-channel.service';
import { OtpDeliveryService } from '../../src/infrastructure/auth-channel/otp-delivery.service';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { TransactionRunner } from '../../src/infrastructure/prisma/transaction.runner';
import { AuditEventRepository } from '../../src/infrastructure/persistence/iam/audit-event.repository';
import { UserRepository } from '../../src/infrastructure/persistence/iam/user.repository';
import { RoleRepository } from '../../src/infrastructure/persistence/iam/role.repository';
import { SessionRepository } from '../../src/infrastructure/persistence/iam/session.repository';
import { VerificationTokenRepository } from '../../src/infrastructure/persistence/iam/verification-token.repository';
import { AuditService } from '../../src/modules/iam/audit/audit.service';
import { AuthenticationService } from '../../src/modules/iam/authentication/services/authentication.service';
import { OtpService } from '../../src/modules/iam/authentication/services/otp.service';
import { TokenService } from '../../src/modules/iam/authentication/services/token.service';
import { SessionService } from '../../src/modules/iam/authentication/services/session.service';
import { LoginAttemptService } from '../../src/modules/iam/authentication/services/login-attempt.service';
import { LegalAcceptanceService } from '../../src/modules/iam/legal/legal-acceptance.service';
import { SecurityEventsBus } from '../../src/shared/security-events/security-events.bus';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';
import { emailAuthenticationServices } from '../support/auth-channel';
import { currentLegalAcceptance } from '../support/legal-acceptance';
import { makeTestSecret } from '../support/test-secrets';

const suite = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
jest.setTimeout(120_000);

// Use the real template and service graph, only replacing external delivery.
// Never return the rendered message or code in an assertion failure.
class TestMailbox extends MailPort {
  private readonly codes = new Map<string, string>();
  async send(message: MailMessage) {
    const code = /\b[0-9]{6}\b/u.exec(message.text)?.[0];
    if (code) this.codes.set(message.to, code);
  }
  collect(address: string) {
    const code = this.codes.get(address);
    this.codes.delete(address);
    if (!code) throw new Error('Missing OTP delivery in the test mailbox');
    return code;
  }
}

suite('OTP signup and profile email binding (isolated PostgreSQL)', () => {
  let db: IsolatedDatabase;
  let module: TestingModule;
  let auth: AuthenticationService;
  const mail = new TestMailbox();
  const ctx = {
    device: { ipAddress: '127.0.0.1', userAgent: 'otp-test', clientKind: 'WEB' as const },
    requestId: null,
  };
  const signup = {
    firstName: 'Test',
    lastName: 'Customer',
    legalAcceptance: currentLegalAcceptance(),
  };
  beforeAll(async () => {
    db = await createIsolatedDatabase('otp_binding');
    await db.prisma.role.createMany({
      data: [{ name: 'customer', isSystem: true }],
      skipDuplicates: true,
    });
    const secret = makeTestSecret('otp-binding');
    const config = new AppConfigService(
      new ConfigService<AppEnv, true>(
        envSchema.parse({
          NODE_ENV: 'test',
          DATABASE_URL: process.env.DATABASE_URL,
          JWT_ACCESS_SECRET: secret,
          JWT_ISSUER: 'hsm-api',
          JWT_AUDIENCE: 'hsm-clients',
          AUTH_ANTI_ENUM_DELAY_MS: 0,
        }),
      ),
    );
    const [channels, delivery] = emailAuthenticationServices(config, mail);
    module = await Test.createTestingModule({
      providers: [
        { provide: JwtService, useValue: new JwtService({ secret }) },
        { provide: AppConfigService, useValue: config },
        { provide: PrismaService, useValue: { client: db.prisma } },
        { provide: AuthChannelService, useValue: channels },
        { provide: OtpDeliveryService, useValue: delivery },
        TransactionRunner,
        AuditEventRepository,
        UserRepository,
        RoleRepository,
        SessionRepository,
        VerificationTokenRepository,
        AuditService,
        AuthenticationService,
        OtpService,
        TokenService,
        SessionService,
        LoginAttemptService,
        LegalAcceptanceService,
        SecurityEventsBus,
      ],
    }).compile();
    auth = module.get(AuthenticationService);
  });
  afterAll(async () => {
    await module?.close();
    await db?.dispose();
  });

  async function register(email: string) {
    const { challengeId } = await auth.register({ email, ...signup }, ctx);
    return auth.verifyOtp(challengeId, mail.collect(email), ctx);
  }

  it('starts fresh by email only, commits no grant on the signup prompt and admits exactly one concurrent confirmation', async () => {
    const email = 'new@example.test';
    const { challengeId } = await auth.login({ email }, ctx);
    const code = mail.collect(email);
    const where = { challengeId };
    const stored = await db.prisma.verificationToken.findUniqueOrThrow({ where });
    expect(stored.tokenHash.startsWith('otp-v4:$argon2id$')).toBe(true);
    const userId = stored.userId;
    await expect(auth.verifyOtp(challengeId, code, ctx)).rejects.toMatchObject({
      response: { code: 'AUTH_SIGNUP_REQUIRED' },
    });
    expect(await db.prisma.session.count({ where: { userId } })).toBe(0);
    expect(await db.prisma.userRole.count({ where: { userId } })).toBe(0);
    expect(await db.prisma.userLegalAcceptance.count({ where: { userId } })).toBe(0);
    const results = await Promise.allSettled([
      auth.verifyOtp(challengeId, code, ctx, signup),
      auth.verifyOtp(challengeId, code, ctx, signup),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled').length).toBe(1);
    expect(await db.prisma.session.count({ where: { userId } })).toBe(1);
    expect(await db.prisma.userRole.count({ where: { userId } })).toBe(1);
    expect(await db.prisma.userLegalAcceptance.count({ where: { userId } })).toBe(2);
    const user = await db.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.emailVerifiedAt).toBeInstanceOf(Date);
    expect(user.publicCode).toMatch(/^U[0-9]{2}[A-Z0-9]{6}$/u);
    expect((await db.prisma.verificationToken.findUniqueOrThrow({ where })).usedAt).toBeInstanceOf(
      Date,
    );
  });

  it('preserves the verified address until confirmation in the originating session, then invalidates stale proofs', async () => {
    const email = 'old@example.test';
    const { user, issued } = await register(email);
    const sessionId = issued.session.id;
    const secondChallenge = await auth.login({ email }, ctx);
    const second = await auth.verifyOtp(secondChallenge.challengeId, mail.collect(email), ctx);
    const oldLogin = await auth.login({ email }, ctx);
    const oldCode = mail.collect(email);
    const replacement = 'replacement@example.test';
    const first = await auth.requestEmailEnrollment(user.id, replacement, sessionId, ctx);
    const firstCode = mail.collect(replacement);
    const { challengeId } = await auth.requestEmailEnrollment(user.id, replacement, sessionId, ctx);
    const code = mail.collect(replacement);
    const confirm = (sid: string) =>
      auth.verifyEmailEnrollment(user.id, challengeId, code, sid, ctx);
    const invalid = { response: { code: 'AUTH_OTP_INVALID' } };
    await expect(
      auth.verifyEmailEnrollment(user.id, first.challengeId, firstCode, sessionId, ctx),
    ).rejects.toMatchObject(invalid);
    await expect(confirm(second.issued.session.id)).rejects.toMatchObject(invalid);
    await expect(auth.verifyOtp(challengeId, code, ctx)).rejects.toMatchObject(invalid);
    await expect(auth.resendOtp(challengeId, ctx)).rejects.toMatchObject(invalid);
    const current = () =>
      db.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { email: true, emailVerifiedAt: true },
      });
    expect(await current()).toEqual({ email, emailVerifiedAt: user.emailVerifiedAt });
    await confirm(sessionId);
    expect(await current()).toEqual({ email: replacement, emailVerifiedAt: expect.any(Date) });
    await expect(confirm(sessionId)).rejects.toMatchObject(invalid);
    await expect(auth.verifyOtp(oldLogin.challengeId, oldCode, ctx)).rejects.toMatchObject(invalid);
  });

  it('only one of two active users can claim a new address even on simultaneous verification', async () => {
    const first = await register('a@example.test');
    const second = await register('b@example.test');
    const email = 'race@example.test';
    async function prepare({ user, issued }: Awaited<ReturnType<typeof register>>) {
      const sessionId = issued.session.id;
      const { challengeId } = await auth.requestEmailEnrollment(user.id, email, sessionId, ctx);
      const code = mail.collect(email);
      return () => auth.verifyEmailEnrollment(user.id, challengeId, code, sessionId, ctx);
    }
    const a = await prepare(first);
    const b = await prepare(second);
    const results = await Promise.allSettled([a(), b()]);
    expect(results.filter((result) => result.status === 'fulfilled').length).toBe(1);
    expect(results.find((result) => result.status === 'rejected')?.reason).toMatchObject({
      response: { code: 'AUTH_OTP_INVALID' },
    });
    expect(await db.prisma.user.count({ where: { email } })).toBe(1);
  });

  it('a stale anonymous signup cannot reserve a contact against its verified owner', async () => {
    const { user, issued } = await register('active@example.test');
    const email = 'unused@example.test';
    const signupChallenge = await auth.register({ email, ...signup }, ctx);
    const staleCode = mail.collect(email);
    const { challengeId } = await auth.requestEmailEnrollment(
      user.id,
      email,
      issued.session.id,
      ctx,
    );
    await auth.verifyEmailEnrollment(
      user.id,
      challengeId,
      mail.collect(email),
      issued.session.id,
      ctx,
    );
    expect((await db.prisma.user.findUniqueOrThrow({ where: { email } })).id).toBe(user.id);
    await expect(auth.verifyOtp(signupChallenge.challengeId, staleCode, ctx)).rejects.toMatchObject(
      { response: { code: 'AUTH_OTP_INVALID' } },
    );
    const stale = await db.prisma.verificationToken.findUniqueOrThrow({
      where: { challengeId: signupChallenge.challengeId },
    });
    expect(stale.usedAt).toBeInstanceOf(Date);
    expect(stale.signupData).toBeNull();
  });
});
