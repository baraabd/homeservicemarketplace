// AuthenticationService orchestrates every credentialed flow. These tests
// mock every collaborator and pin the security-critical invariants:
//   - anti-enumeration on register / forgot-password / resend-verification
//   - constant-time login verify even for unknown users
//   - lockout on failed login
//   - email verification is idempotent
//   - password reset revokes every session for the user
//   - audit writes happen on all security-relevant transitions

import { UnauthorizedException } from '@nestjs/common';
import type { Role, User, UserRole } from '@homeservicemarketplace/database';

import { AuthChannelService } from '../../../../infrastructure/auth-channel/auth-channel.service';
import { OtpDeliveryService } from '../../../../infrastructure/auth-channel/otp-delivery.service';
import type { AppConfigService } from '../../../../config/app-config.service';
import { MailPort } from '../../../../infrastructure/mail/mail.port';
import type { RoleRepository } from '../../../../infrastructure/persistence/iam/role.repository';
import type { UserRepository } from '../../../../infrastructure/persistence/iam/user.repository';
import type { TransactionRunner } from '../../../../infrastructure/prisma/transaction.runner';
import type { SecurityEventsBus } from '../../../../shared/security-events/security-events.bus';
import type { AuditService } from '../../audit/audit.service';
import { CURRENT_LEGAL_DOCUMENTS, LEGAL_DOCUMENT_KINDS } from '@homeservicemarketplace/contracts';
import { LegalAcceptanceService } from '../../legal/legal-acceptance.service';
import { AuthenticationService } from './authentication.service';
import type { LoginAttemptService } from './login-attempt.service';
import type { PasswordService } from './password.service';
import type { SessionService } from './session.service';
import type { VerificationService } from './verification.service';

// Negative approval scenarios must arrange their own draft documents rather
// than depending on the deployment registry remaining unapproved forever.
jest.mock('@homeservicemarketplace/contracts', () => {
  const actual = jest.requireActual<typeof import('@homeservicemarketplace/contracts')>(
    '@homeservicemarketplace/contracts',
  );
  return { ...actual, CURRENT_LEGAL_DOCUMENTS: { ...actual.CURRENT_LEGAL_DOCUMENTS } };
});

afterEach(() => jest.restoreAllMocks());

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 'u-1',
    publicCode: 'U268K4M2P',
    email: 'ada@example.com',
    phoneNumber: null,
    phoneVerifiedAt: null,
    passwordHash: '$argon2id$fake',
    firstName: 'Ada',
    lastName: 'Lovelace',
    isActive: true,
    status: 'ACTIVE',
    emailVerifiedAt: new Date(),
    passwordUpdatedAt: null,
    providerRoleRevokedAt: null,
    customerRoleRevokedAt: null,
    failedLoginCount: 0,
    lockedUntil: null,
    mfaEnabled: false,
    mfaSecret: null,
    mfaEnrolledAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...overrides,
  };
}

interface FakeTx {
  outboxEvent: { createMany: jest.Mock };
  $queryRaw: jest.Mock;
  user: { update: jest.Mock; updateMany: jest.Mock };
  userLegalAcceptance: { createMany: jest.Mock; findMany: jest.Mock };
}

// K02 — the exact current policy versions a signup names.
const legalAcceptance = {
  termsVersion: CURRENT_LEGAL_DOCUMENTS.TERMS_OF_SERVICE.version,
  privacyVersion: CURRENT_LEGAL_DOCUMENTS.PRIVACY_NOTICE.version,
  locale: 'en' as const,
};

function makeHarness(requireVerification = true) {
  const users = {
    findByEmail: jest.fn(),
    findByPhoneNumber: jest.fn(),
    findById: jest.fn(),
    create: jest.fn(),
    assignRole: jest.fn(),
    listRoles: jest.fn().mockResolvedValue([]),
  } as unknown as jest.Mocked<UserRepository>;

  const roles = {
    findByName: jest.fn().mockResolvedValue({ id: 'role-customer', name: 'customer' } as Role),
  } as unknown as jest.Mocked<RoleRepository>;

  const passwords = {
    hash: jest.fn().mockResolvedValue('$argon2id$hashed'),
    verify: jest.fn(),
    needsRehash: jest.fn().mockReturnValue(false),
  } as unknown as jest.Mocked<PasswordService>;

  const verification = {
    issue: jest
      .fn()
      // Shape of a real mintOpaqueToken(32) value: 43 base64url characters.
      .mockResolvedValue({
        raw: 'tok-raw-'.padEnd(43, 'x'),
        expiresAt: new Date(Date.now() + 60_000),
      }),
    consume: jest.fn(),
    revokeOutstandingForUser: jest.fn().mockResolvedValue({ count: 0 }),
  } as unknown as jest.Mocked<VerificationService>;

  // OTP service double. The per-test expectations override these
  // mockResolvedValue defaults where needed (e.g. REGISTRATION_OTP path).
  const preparedOtp = {
    challengeId: 'chal-fake',
    rawCode: '123456',
    tokenHash: 'synthetic-argon2-otp-hash',
  };
  const otp = {
    prepare: jest.fn().mockResolvedValue(preparedOtp),
    issue: jest.fn().mockResolvedValue({
      challengeId: 'chal-fake',
      rawCode: '123456',
      expiresAt: new Date(Date.now() + 5 * 60_000),
      expiresInSeconds: 300,
    }),
    verifyForLogin: jest.fn(),
    verifyForPasswordReset: jest.fn(),
    verifyForPhoneEnrollment: jest.fn(),
    verifyForEmailEnrollment: jest.fn(),
    resend: jest.fn(),
  } as unknown as jest.Mocked<import('./otp.service').OtpService>;

  const sessions = {
    createForLogin: jest.fn(),
    revokeById: jest.fn().mockResolvedValue(['sess-1']),
    revokeAllForUser: jest.fn().mockResolvedValue(0),
    rotate: jest.fn(),
    peekByRefreshRaw: jest.fn(),
    findBrowserLogoutSession: jest.fn(),
  } as unknown as jest.Mocked<SessionService>;

  const attempts = {
    isLocked: jest.fn().mockReturnValue(false),
    recordSuccess: jest.fn().mockResolvedValue(undefined),
    recordFailure: jest.fn().mockResolvedValue({ locked: false }),
  } as unknown as jest.Mocked<LoginAttemptService>;

  const fakeTx: FakeTx = {
    outboxEvent: { createMany: jest.fn() },
    $queryRaw: jest.fn().mockResolvedValue([]),
    user: {
      update: jest.fn().mockResolvedValue(undefined),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    userLegalAcceptance: {
      createMany: jest.fn().mockResolvedValue({ count: 2 }),
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
  const tx = {
    run: jest.fn(async <T>(fn: (t: unknown) => Promise<T>) => fn(fakeTx)),
  } as unknown as TransactionRunner;

  const audit = {
    record: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<AuditService>;

  // AUTH_ANTI_ENUM_DELAY_MS=0 keeps the timing-floor padding from slowing
  // unit tests. AUTH_REQUIRE_EMAIL_VERIFICATION=true so verification.issue
  // fires as expected in the register tests.
  const config: AppConfigService = {
    get: (k: string) => {
      if (k === 'AUTH_ANTI_ENUM_DELAY_MS') return 0;
      if (k === 'AUTH_REQUIRE_EMAIL_VERIFICATION') return requireVerification;
      return undefined;
    },
  } as unknown as AppConfigService;

  // R21 — a transport-only MailPort: the base enqueue/dispatch render the
  // intent after commit and hand it to `send`, the spy every assertion reads.
  class SpyMail extends MailPort {
    send(): Promise<void> {
      return Promise.resolve();
    }
  }
  const mail = Object.assign(new SpyMail(), {
    send: jest.fn().mockResolvedValue(undefined),
  }) as unknown as jest.Mocked<MailPort>;

  // D-2/D-4: post-commit socket teardown. Publishing is fire-and-forget, so
  // the double is a plain spy the assertions below read back.
  const securityEvents = {
    emitSessionRevoked: jest.fn(),
    emitAllSessionsRevoked: jest.fn(),
    emitRolesChanged: jest.fn(),
    emitProviderStatusChanged: jest.fn(),
  } as unknown as SecurityEventsBus;

  const channels = {
    getChannel: jest.fn().mockResolvedValue('email'),
    getPublicConfig: jest.fn(),
    assertWhatsAppReady: jest.fn(),
  } as unknown as jest.Mocked<AuthChannelService>;
  channels.getPublicConfig.mockImplementation(async () => ({
    otpChannel: await channels.getChannel(),
    whatsappAvailable: true,
  }));
  const delivery = new OtpDeliveryService(mail, channels);
  jest.spyOn(delivery, 'enqueue');
  jest.spyOn(delivery, 'dispatch');

  const svc = new AuthenticationService(
    users,
    roles,
    passwords,
    verification,
    otp,
    sessions,
    attempts,
    tx,
    audit,
    config,
    securityEvents,
    mail,
    new LegalAcceptanceService(config),
    channels,
    delivery,
  );

  return {
    svc,
    users,
    roles,
    passwords,
    verification,
    otp,
    preparedOtp,
    sessions,
    attempts,
    tx,
    audit,
    config,
    securityEvents,
    mail,
    channels,
    delivery,
    fakeTx,
  };
}

function withSignupRecords(h: ReturnType<typeof makeHarness>) {
  h.users.listRoles.mockResolvedValue([{ role: { name: 'customer', deletedAt: null } }] as never);
  h.fakeTx.userLegalAcceptance.findMany.mockResolvedValue(
    LEGAL_DOCUMENT_KINDS.map((documentKind) => ({ documentKind })),
  );
  return h;
}

const ctx = {
  device: { ipAddress: '1.1.1.1', userAgent: 'ua', clientKind: 'WEB' as const },
  requestId: 'req-1',
};

describe('AuthenticationService', () => {
  describe('register', () => {
    it('creates a user, assigns the default customer role, sends a verification email, audits CREATED', async () => {
      const h = makeHarness();
      h.users.findByEmail.mockResolvedValueOnce(null);
      h.users.create.mockResolvedValueOnce(makeUser({ id: 'new-u', email: 'ada@example.com' }));

      await h.svc.register(
        {
          email: 'Ada@Example.COM',
          password: 'a-reasonable-passphrase',
          firstName: '  Ada  ',
          lastName: 'Lovelace',
          legalAcceptance,
        },
        ctx,
      );

      expect(h.fakeTx.outboxEvent.createMany).not.toHaveBeenCalled();
      // Email normalized (trim + lowercase)
      expect(h.users.findByEmail).toHaveBeenCalledWith('ada@example.com', expect.anything());
      const createArgs = h.users.create.mock.calls[0]![0];
      expect(createArgs.email).toBe('ada@example.com');
      expect(createArgs.firstName).toBe('Ada'); // trimmed
      expect(h.users.assignRole).toHaveBeenCalledWith('new-u', 'role-customer', expect.anything());
      // Registration pivoted from a link token (EMAIL_VERIFICATION) to a
      // short-form OTP challenge (REGISTRATION_OTP) — see otp.service.ts.
      // No session is issued here; the session is issued only on verify-otp.
      expect(h.otp.issue).toHaveBeenCalledWith(
        'new-u',
        'REGISTRATION_OTP',
        expect.anything(),
        { channel: 'email', destination: 'ada@example.com' },
        h.preparedOtp,
      );
      expect(h.verification.issue).not.toHaveBeenCalled();
      expect(h.mail.send).toHaveBeenCalled();
      expect(h.audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'USER_REGISTERED', metadata: { outcome: 'created' } }),
        expect.anything(),
      );
    });

    it('K02: records the exact accepted Terms and Privacy versions in the account transaction', async () => {
      const h = makeHarness();
      h.users.findByEmail.mockResolvedValueOnce(null);
      h.users.create.mockResolvedValueOnce(makeUser({ id: 'new-u' }));
      await h.svc.register(
        {
          email: 'n@example.com',
          password: 'x'.repeat(12),
          firstName: 'A',
          lastName: 'B',
          legalAcceptance,
        },
        ctx,
      );
      const rows = h.fakeTx.userLegalAcceptance.createMany.mock.calls[0]![0].data;
      expect(rows).toEqual([
        expect.objectContaining({
          userId: 'new-u',
          documentKind: 'TERMS_OF_SERVICE',
          version: legalAcceptance.termsVersion,
          source: 'SIGNUP',
        }),
        expect.objectContaining({
          userId: 'new-u',
          documentKind: 'PRIVACY_NOTICE',
          version: legalAcceptance.privacyVersion,
          source: 'SIGNUP',
        }),
      ]);
      expect(rows[0].acceptedAt).toBeInstanceOf(Date);
    });

    it('refuses signup uniformly when the default role is missing', async () => {
      const h = makeHarness();
      h.roles.findByName.mockResolvedValueOnce(null);
      await expect(
        h.svc.register(
          {
            email: 'n@example.com',
            password: 'x'.repeat(12),
            firstName: 'A',
            lastName: 'B',
            legalAcceptance,
          },
          ctx,
        ),
      ).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE', status: 503 });
      expect(h.users.findByEmail).not.toHaveBeenCalled();
      expect(h.users.create).not.toHaveBeenCalled();
      expect(h.fakeTx.userLegalAcceptance.createMany).not.toHaveBeenCalled();
      expect(h.mail.send).not.toHaveBeenCalled();
    });

    it('K02: a stale policy version is refused (409) BEFORE any account lookup', async () => {
      const h = makeHarness();
      await expect(
        h.svc.register(
          {
            email: 'n@example.com',
            password: 'x'.repeat(12),
            firstName: 'A',
            lastName: 'B',
            legalAcceptance: { ...legalAcceptance, termsVersion: 'ksa-terms-old' },
          },
          ctx,
        ),
      ).rejects.toMatchObject({
        status: 409,
        details: expect.objectContaining({ reason: 'LEGAL_VERSION_STALE' }),
      });
      expect(h.users.findByEmail).not.toHaveBeenCalled();
      expect(h.users.create).not.toHaveBeenCalled();
    });

    it.each([undefined, true, false])(
      'production refuses draft policies with rehearsal flag %s',
      async (flag) => {
        for (const kind of LEGAL_DOCUMENT_KINDS) {
          jest.replaceProperty(CURRENT_LEGAL_DOCUMENTS, kind, {
            ...CURRENT_LEGAL_DOCUMENTS[kind],
            version: `fixture-${kind.toLowerCase()}.draft-1`,
            status: 'DRAFT',
            approvalReference: null,
          });
        }
        const draftAcceptance = {
          termsVersion: CURRENT_LEGAL_DOCUMENTS.TERMS_OF_SERVICE.version,
          privacyVersion: CURRENT_LEGAL_DOCUMENTS.PRIVACY_NOTICE.version,
          locale: 'en' as const,
        };
        const h = makeHarness();
        const prodConfig = {
          get: (key: string) => {
            if (key === 'NODE_ENV') return 'production';
            if (key === 'LEGAL_DRAFT_ACCEPTANCE_ALLOWED') return flag;
            return key === 'AUTH_ANTI_ENUM_DELAY_MS' ? 0 : undefined;
          },
        } as unknown as AppConfigService;
        const prodSvc = new AuthenticationService(
          h.users,
          h.roles,
          h.passwords,
          h.verification,
          h.otp,
          h.sessions,
          h.attempts,
          h.tx,
          h.audit,
          prodConfig,
          h.securityEvents,
          h.mail,
          new LegalAcceptanceService(prodConfig),
          h.channels,
          h.delivery,
        );
        await expect(
          prodSvc.register(
            {
              email: 'n@example.com',
              password: 'x'.repeat(12),
              firstName: 'A',
              lastName: 'B',
              legalAcceptance: draftAcceptance,
            },
            ctx,
          ),
        ).rejects.toMatchObject({ status: 409, details: { reason: 'LEGAL_ACCEPTANCE_CLOSED' } });
        expect(h.users.findByEmail).not.toHaveBeenCalled();
      },
    );

    it('anti-enumeration timing floor: register pads the response so duplicate vs new takes >= AUTH_ANTI_ENUM_DELAY_MS', async () => {
      // Build a service with the floor enabled (the suite-level config sets 0).
      const local = makeHarness();
      const flooredConfig = {
        get: (k: string) => (k === 'AUTH_ANTI_ENUM_DELAY_MS' ? 150 : undefined),
      } as unknown as AppConfigService;
      const flooredSvc = new AuthenticationService(
        local.users,
        local.roles,
        local.passwords,
        local.verification,
        local.otp,
        local.sessions,
        local.attempts,
        local.tx,
        local.audit,
        flooredConfig,
        local.securityEvents,
        local.mail,
        new LegalAcceptanceService(flooredConfig),
        local.channels,
        local.delivery,
      );
      local.users.findByEmail.mockResolvedValueOnce(makeUser()); // duplicate path (fast)
      const t0 = Date.now();
      await flooredSvc.register(
        {
          email: 'ada@example.com',
          password: 'x'.repeat(12),
          firstName: 'A',
          lastName: 'B',
          legalAcceptance,
        },
        ctx,
      );
      const elapsed = Date.now() - t0;
      expect(elapsed).toBeGreaterThanOrEqual(140); // small jitter tolerance
    });

    describe('restarting an unfinished email signup', () => {
      const input = {
        email: 'Ada@Example.COM',
        password: 'a-reasonable-passphrase',
        firstName: 'Replacement',
        lastName: 'Name',
        legalAcceptance,
      };
      const pending = makeUser({ status: 'PENDING_VERIFICATION', emailVerifiedAt: null });

      function pendingSignup() {
        const h = withSignupRecords(makeHarness());
        h.users.findByEmail.mockResolvedValue(pending);
        h.passwords.verify.mockResolvedValue(true);
        return h;
      }

      it('rotates only the registration code after checking the locked account', async () => {
        const h = pendingSignup();
        h.users.findByEmail.mockResolvedValueOnce(pending).mockImplementationOnce(async () => {
          expect(h.fakeTx.$queryRaw).toHaveBeenCalledTimes(1);
          return { ...pending, passwordHash: 'current-hash' };
        });

        const result = await h.svc.register(input, ctx);

        expect(h.passwords.verify).toHaveBeenCalledWith('current-hash', input.password);
        expect(result).toMatchObject({ channel: 'email', challengeId: 'chal-fake' });
        expect(h.delivery.enqueue).toHaveBeenCalledWith(
          expect.objectContaining({
            destination: pending.email,
            userId: pending.id,
            channel: 'email',
            purpose: 'REGISTRATION_OTP',
          }),
          h.fakeTx,
        );
        expect(h.delivery.dispatch).toHaveBeenCalledTimes(1);
        expect(h.users.create).not.toHaveBeenCalled();
        expect(h.users.assignRole).not.toHaveBeenCalled();
        expect(h.fakeTx.userLegalAcceptance.createMany).not.toHaveBeenCalled();
        expect(h.fakeTx.user.update).not.toHaveBeenCalled();
        expect(h.sessions.createForLogin).not.toHaveBeenCalled();
      });

      it.each([
        'wrong password',
        'verified',
        'locked',
        'mixed contacts',
        'reassigned',
        'missing consent',
        'privileged',
      ] as const)(
        'leaves existing codes untouched and returns a neutral response for %s',
        async (reason) => {
          const h = pendingSignup();
          if (reason === 'wrong password') h.passwords.verify.mockResolvedValue(false);
          if (reason === 'verified') h.users.findByEmail.mockResolvedValue(makeUser());
          if (reason === 'locked') h.attempts.isLocked.mockReturnValue(true);
          if (reason === 'mixed contacts')
            h.users.findByEmail.mockResolvedValue({ ...pending, phoneNumber: '+966500000001' });
          if (reason === 'reassigned')
            h.users.findByEmail
              .mockResolvedValueOnce(pending)
              .mockResolvedValueOnce({ ...pending, id: 'new-owner' });
          if (reason === 'missing consent')
            h.fakeTx.userLegalAcceptance.findMany.mockResolvedValue([]);
          if (reason === 'privileged')
            h.users.listRoles.mockResolvedValue([
              { role: { name: 'admin', deletedAt: null } },
            ] as never);
          const result = await h.svc.register(input, ctx);
          expect(result).toMatchObject({ channel: 'email', codeLength: 6, expiresInSeconds: 300 });
          expect(result.challengeId).not.toBe('chal-fake');
          expect(h.passwords.verify).toHaveBeenCalledTimes(1);
          expect(h.otp.issue).not.toHaveBeenCalled();
          expect(h.delivery.enqueue).not.toHaveBeenCalled();
          expect(h.sessions.createForLogin).not.toHaveBeenCalled();
        },
      );
    });

    it('anti-enumeration: duplicate email does NOT create a user, does NOT send mail, but audits DUPLICATE', async () => {
      const h = makeHarness();
      h.users.findByEmail.mockResolvedValueOnce(makeUser({ id: 'existing-u' }));

      await h.svc.register(
        {
          email: 'ada@example.com',
          password: 'x'.repeat(12),
          firstName: 'A',
          lastName: 'B',
          legalAcceptance,
        },
        ctx,
      );

      expect(h.users.create).not.toHaveBeenCalled();
      expect(h.fakeTx.outboxEvent.createMany).not.toHaveBeenCalled();
      expect(h.mail.send).not.toHaveBeenCalled();
      expect(h.audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'USER_REGISTERED', metadata: { outcome: 'duplicate' } }),
        expect.anything(),
      );
    });
  });

  describe('verifyEmail', () => {
    it('flips status=ACTIVE + emailVerifiedAt when the token is valid', async () => {
      const h = makeHarness();
      h.verification.consume.mockResolvedValueOnce('u-1');
      h.users.findById.mockResolvedValueOnce(
        makeUser({ id: 'u-1', status: 'PENDING_VERIFICATION', emailVerifiedAt: null }),
      );

      await h.svc.verifyEmail('t'.repeat(32), ctx);
      expect(h.fakeTx.outboxEvent.createMany).toHaveBeenCalledTimes(1);

      expect(h.fakeTx.user.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ id: 'u-1', isActive: true, deletedAt: null }),
        data: expect.objectContaining({ status: 'ACTIVE', emailVerifiedAt: expect.any(Date) }),
      });
      expect(h.audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'EMAIL_VERIFIED' }),
        expect.anything(),
      );
    });

    it('is idempotent: already-verified user does not get updated a second time', async () => {
      const h = makeHarness();
      h.verification.consume.mockResolvedValueOnce('u-1');
      h.users.findById.mockResolvedValueOnce(makeUser({ emailVerifiedAt: new Date() }));

      await h.svc.verifyEmail('t'.repeat(32), ctx);

      expect(h.fakeTx.user.update).not.toHaveBeenCalled();
    });

    it('rejects an invalid / used / expired token with a stable error code', async () => {
      const h = makeHarness();
      h.verification.consume.mockResolvedValueOnce(null);
      await expect(h.svc.verifyEmail('bad', ctx)).rejects.toThrow();
    });
  });

  describe('login', () => {
    it('rejects with AUTH_INVALID_CREDENTIALS when user not found AND still runs password.verify (constant time)', async () => {
      const h = makeHarness();
      h.users.findByEmail.mockResolvedValue(null);
      h.passwords.verify.mockResolvedValueOnce(false);

      await expect(h.svc.login({ email: 'nobody@x.com', password: 'pw' }, ctx)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(h.passwords.verify).toHaveBeenCalled();
      expect(h.audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'LOGIN_FAILED',
          metadata: expect.objectContaining({ reason: 'unknown_user' }),
        }),
        expect.anything(),
      );
    });

    it('records a failure and audits LOGIN_FAILED when password is wrong', async () => {
      const h = makeHarness();
      h.users.findByEmail.mockResolvedValue(makeUser());
      h.passwords.verify.mockResolvedValueOnce(false);
      await expect(h.svc.login({ email: 'ada@example.com', password: 'pw' }, ctx)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(h.attempts.recordFailure).toHaveBeenCalled();
      expect(h.audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'LOGIN_FAILED' }),
        expect.anything(),
      );
    });

    it('audits LOGIN_LOCKED when the failure pushes the counter over the threshold', async () => {
      const h = makeHarness();
      h.users.findByEmail.mockResolvedValue(makeUser());
      h.passwords.verify.mockResolvedValueOnce(false);
      h.attempts.recordFailure.mockResolvedValueOnce({ locked: true });
      await expect(h.svc.login({ email: 'ada@example.com', password: 'pw' }, ctx)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(h.audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'LOGIN_LOCKED' }),
        expect.anything(),
      );
    });

    it('rejects unverified account with AUTH_ACCOUNT_UNVERIFIED (not a credentials code)', async () => {
      const h = makeHarness();
      h.users.findByEmail.mockResolvedValue(makeUser({ emailVerifiedAt: null }));
      h.passwords.verify.mockResolvedValueOnce(true);
      await expect(
        h.svc.login({ email: 'ada@example.com', password: 'pw' }, ctx),
      ).rejects.toMatchObject({ response: { code: 'AUTH_ACCOUNT_UNVERIFIED' } });
    });

    it.each([null, new Date()])(
      'directs a dedicated technician to the password portal without issuing OTP (verified at %s)',
      async (emailVerifiedAt) => {
        const h = makeHarness();
        h.users.findByEmail.mockResolvedValue(makeUser({ emailVerifiedAt }));
        h.users.listRoles.mockResolvedValue([{ role: { name: 'technical' } }] as never);
        h.passwords.verify.mockResolvedValueOnce(true);
        await expect(
          h.svc.login({ email: 'ada@example.com', password: 'pw' }, ctx),
        ).rejects.toMatchObject({
          status: 403,
          response: { code: 'AUTH_TECHNICAL_LOGIN_REQUIRED' },
        });
        expect(h.users.listRoles).toHaveBeenCalledWith('u-1', h.fakeTx);
        expect(h.attempts.recordSuccess).not.toHaveBeenCalled();
        expect(h.otp.issue).not.toHaveBeenCalled();
        expect(h.mail.send).not.toHaveBeenCalled();
        expect(h.sessions.createForLogin).not.toHaveBeenCalled();
      },
    );

    it.each(['wrong password', 'inactive', 'locked', 'deleted', 'mfa'])(
      'does not reveal a dedicated technical membership for %s',
      async (state) => {
        const h = makeHarness();
        h.users.findByEmail.mockResolvedValue(
          makeUser({
            emailVerifiedAt: null,
            isActive: state !== 'inactive',
            deletedAt: state === 'deleted' ? new Date() : null,
            mfaEnabled: state === 'mfa',
          }),
        );
        h.users.listRoles.mockResolvedValue([{ role: { name: 'technical' } }] as never);
        h.passwords.verify.mockResolvedValueOnce(state !== 'wrong password');
        h.attempts.isLocked.mockReturnValueOnce(state === 'locked');
        await expect(
          h.svc.login({ email: 'ada@example.com', password: 'pw' }, ctx),
        ).rejects.toMatchObject({
          response: {
            code: state === 'locked' ? 'AUTH_ACCOUNT_LOCKED' : 'AUTH_INVALID_CREDENTIALS',
          },
        });
        if (state !== 'mfa') expect(h.users.listRoles).not.toHaveBeenCalled();
        expect(h.otp.issue).not.toHaveBeenCalled();
        expect(h.sessions.createForLogin).not.toHaveBeenCalled();
      },
    );

    it('retains the OTP flow for administrators with additional technical access', async () => {
      const h = makeHarness();
      h.users.findByEmail.mockResolvedValue(makeUser());
      h.users.listRoles.mockResolvedValue([
        { role: { name: 'technical' } },
        { role: { name: 'admin' } },
      ] as never);
      h.passwords.verify.mockResolvedValueOnce(true);
      (h.otp.issue as jest.Mock).mockResolvedValueOnce({
        challengeId: 'admin-challenge',
        rawCode: '123456',
        expiresAt: new Date(Date.now() + 300_000),
        expiresInSeconds: 300,
      });
      await expect(
        h.svc.login({ email: 'ada@example.com', password: 'pw' }, ctx),
      ).resolves.toMatchObject({ challengeId: 'admin-challenge', channel: 'email' });
      expect(h.otp.issue).toHaveBeenCalledTimes(1);
      expect(h.sessions.createForLogin).not.toHaveBeenCalled();
    });

    it('rejects a locked account even with correct credentials', async () => {
      const h = makeHarness();
      h.users.findByEmail.mockResolvedValue(makeUser());
      h.passwords.verify.mockResolvedValueOnce(true);
      h.attempts.isLocked.mockReturnValueOnce(true);
      await expect(
        h.svc.login({ email: 'ada@example.com', password: 'pw' }, ctx),
      ).rejects.toThrow();
    });

    it('on valid credentials: clears counters, issues a LOGIN_OTP challenge, sends email, does NOT create a session', async () => {
      const h = makeHarness();
      h.users.findByEmail.mockResolvedValue(makeUser());
      h.passwords.verify.mockResolvedValueOnce(true);
      (h.otp.issue as jest.Mock).mockResolvedValueOnce({
        challengeId: 'chal-1',
        rawCode: '123456',
        expiresAt: new Date(Date.now() + 5 * 60_000),
        expiresInSeconds: 300,
      });

      const result = await h.svc.login({ email: 'ada@example.com', password: 'pw' }, ctx);

      expect(h.attempts.recordSuccess).toHaveBeenCalled();
      expect(h.otp.issue).toHaveBeenCalledWith('u-1', 'LOGIN_OTP', expect.anything(), {
        channel: 'email',
        destination: 'ada@example.com',
      });
      expect(result.challengeId).toBe('chal-1');
      expect(result.codeLength).toBeGreaterThanOrEqual(4);
      // Session creation is NOT called here — that happens in verifyOtp.
      expect(h.sessions.createForLogin).not.toHaveBeenCalled();
      // Email send envelope (masked logs) is exercised via the mail mock.
      expect(h.mail.send).toHaveBeenCalledWith(
        expect.objectContaining({ subject: expect.stringMatching(/sign-in code/i) }),
      );
    });
  });

  describe('verifyOtp', () => {
    it('REGISTRATION_OTP success: marks user ACTIVE, issues session, audits LOGIN_SUCCESS via otp', async () => {
      const h = makeHarness();
      const user = makeUser({ id: 'u-9', email: 'ada@example.com' });
      // First call: otp.verify resolves with userId + purpose.
      (h.otp.verifyForLogin as jest.Mock).mockResolvedValueOnce({
        consumed: { userId: 'u-9', purpose: 'REGISTRATION_OTP' },
      });
      h.users.findById
        .mockResolvedValueOnce({ ...user, status: 'PENDING_VERIFICATION', emailVerifiedAt: null })
        .mockResolvedValue(user);
      h.users.listRoles.mockResolvedValueOnce([
        {
          userId: user.id,
          roleId: 'r',
          assignedAt: new Date(),
          role: { name: 'customer' },
        } as UserRole & {
          role: Role;
        },
      ] as never);
      h.sessions.createForLogin.mockResolvedValueOnce({
        session: { id: 'sess-v' },
        access: { token: 'a', jti: 'j', ttlSeconds: 600, expiresAt: new Date() },
        refresh: { raw: 'r', hash: 'h', expiresAt: new Date() },
      } as never);

      const out = await h.svc.verifyOtp('chal-1', '123456', ctx);

      expect(out.user.id).toBe('u-9');
      expect(h.fakeTx.outboxEvent.createMany).toHaveBeenCalledTimes(1);
      expect(h.fakeTx.outboxEvent.createMany.mock.calls[0][0].data.payload).toEqual({
        event: 'registered',
        userId: 'u-9',
        registeredAs: 'customer',
      });
      expect(h.fakeTx.user.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: 'ACTIVE' }) }),
      );
      expect(h.sessions.createForLogin).toHaveBeenCalled();
      expect(h.audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'LOGIN_SUCCESS',
          metadata: expect.objectContaining({ via: 'otp' }),
        }),
        h.fakeTx,
      );
      expect(h.sessions.createForLogin).toHaveBeenCalledWith(expect.anything(), h.fakeTx);
    });

    it('LOGIN_OTP success: issues session without touching the user row', async () => {
      const h = makeHarness();
      const user = makeUser({ id: 'u-10' });
      (h.otp.verifyForLogin as jest.Mock).mockResolvedValueOnce({
        consumed: { userId: 'u-10', purpose: 'LOGIN_OTP' },
      });
      h.users.findById.mockResolvedValueOnce(user);
      h.users.listRoles.mockResolvedValueOnce([] as never);
      h.sessions.createForLogin.mockResolvedValueOnce({
        session: { id: 'sess-x' },
        access: { token: 'a', jti: 'j', ttlSeconds: 600, expiresAt: new Date() },
        refresh: { raw: 'r', hash: 'h', expiresAt: new Date() },
      } as never);

      await h.svc.verifyOtp('chal-2', '999999', ctx);

      expect(h.fakeTx.user.update).not.toHaveBeenCalled();
      expect(h.fakeTx.outboxEvent.createMany).not.toHaveBeenCalled();
      expect(h.sessions.createForLogin).toHaveBeenCalled();
    });

    it('propagates AUTH_OTP_INVALID from the OtpService (no session issued)', async () => {
      const h = makeHarness();
      const { BadRequestException } = await import('@nestjs/common');
      (h.otp.verifyForLogin as jest.Mock).mockRejectedValueOnce(
        new BadRequestException({ code: 'AUTH_OTP_INVALID' }),
      );

      await expect(h.svc.verifyOtp('chal-x', '000000', ctx)).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'AUTH_OTP_INVALID' }),
      });
      expect(h.sessions.createForLogin).not.toHaveBeenCalled();
    });
  });

  describe('forgotPassword', () => {
    it('silent anti-enumeration when the email does not exist', async () => {
      const h = makeHarness();
      h.users.findByEmail.mockResolvedValueOnce(null);
      await h.svc.forgotPassword('nobody@x.com', ctx);
      expect(h.verification.issue).not.toHaveBeenCalled();
      expect(h.mail.send).not.toHaveBeenCalled();
    });

    it('issues a PASSWORD_RESET token and sends mail for an existing user', async () => {
      const h = makeHarness();
      h.users.findByEmail.mockResolvedValue(makeUser());
      await h.svc.forgotPassword('ada@example.com', ctx);
      expect(h.verification.issue).toHaveBeenCalledWith('u-1', 'PASSWORD_RESET', expect.anything());
      expect(h.mail.send).toHaveBeenCalled();
      expect(h.audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'PASSWORD_RESET_REQUESTED' }),
        expect.anything(),
      );
    });

    // Regression (phantom reset email). SMTP delivery must NEVER happen inside
    // the token/audit transaction. Root cause of the production 500: mail.send
    // (an ~8s SMTP round trip) ran inside tx.run, blew past Prisma's 5s
    // interactive-transaction timeout, and the trailing audit write threw
    // P2028 — the token row rolled back AFTER the email was already delivered,
    // so the emailed link pointed at a token that did not exist (=> 400).
    it('does NOT send the reset email if the reset transaction fails (no phantom email)', async () => {
      const h = makeHarness();
      h.users.findByEmail.mockResolvedValue(makeUser());
      // Simulate the in-transaction audit/commit failure.
      (h.audit.record as jest.Mock).mockRejectedValueOnce(new Error('P2028 tx expired'));

      await h.svc.forgotPassword('ada@example.com', ctx);

      // The email must not escape a transaction that rolled back.
      expect(h.mail.send).not.toHaveBeenCalled();
    });

    it('sends the reset email only AFTER the token transaction has committed', async () => {
      const h = makeHarness();
      h.users.findByEmail.mockResolvedValue(makeUser());
      const order: string[] = [];
      // Record when the transaction actually commits (fn resolved).
      (h.tx.run as jest.Mock).mockImplementationOnce(
        async (fn: (t: unknown) => Promise<unknown>) => {
          const r = await fn(h.fakeTx);
          order.push('commit');
          return r;
        },
      );
      (h.mail.send as jest.Mock).mockImplementationOnce(async () => {
        order.push('mail');
      });

      await h.svc.forgotPassword('ada@example.com', ctx);

      expect(order).toEqual(['commit', 'mail']);
    });

    it('anti-enumeration: an internal failure still resolves (same public 202 as unknown email)', async () => {
      const h = makeHarness();
      h.users.findByEmail.mockResolvedValue(makeUser());
      (h.audit.record as jest.Mock).mockRejectedValueOnce(new Error('db down'));
      // Must NOT throw — a 500 for a known email vs 202 for an unknown one is
      // an account-existence oracle.
      await expect(h.svc.forgotPassword('ada@example.com', ctx)).resolves.toBeUndefined();
    });

    it('anti-enumeration: a delivery failure after commit still resolves (no oracle)', async () => {
      const h = makeHarness();
      h.users.findByEmail.mockResolvedValue(makeUser());
      (h.mail.send as jest.Mock).mockRejectedValueOnce(new Error('smtp down'));
      await expect(h.svc.forgotPassword('ada@example.com', ctx)).resolves.toBeUndefined();
    });
  });

  describe('resetPassword', () => {
    it('completes the reset and revokes every session for the user', async () => {
      const h = makeHarness();
      h.verification.consume.mockResolvedValueOnce('u-1');

      await h.svc.resetPassword('tok'.repeat(8), 'a-brand-new-passphrase', ctx);

      expect(h.passwords.hash).toHaveBeenCalledWith('a-brand-new-passphrase');
      expect(h.fakeTx.user.update).toHaveBeenCalledWith({
        where: { id: 'u-1' },
        data: expect.objectContaining({ passwordHash: '$argon2id$hashed' }),
      });
      // Session revocation now runs INSIDE the reset transaction, so it is
      // handed the same Prisma tx client (second arg) rather than the base
      // client. This is what makes password-update + token-consume +
      // session-revoke + audit atomic.
      expect(h.sessions.revokeAllForUser).toHaveBeenCalledWith('u-1', expect.anything());
      expect(h.audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'PASSWORD_RESET_COMPLETED' }),
        expect.anything(),
      );
    });

    // Regression (second atomicity defect). Session revocation used to run
    // AFTER the transaction committed. If revocation failed, the password was
    // already changed and the token already consumed while the endpoint
    // returned an error — a retry then hit "invalid/expired link". Revocation
    // must be inside the transaction: if it throws, the completion audit is
    // never written and the whole unit rolls back.
    it('runs session revocation inside the reset transaction (rolls back on failure)', async () => {
      const h = makeHarness();
      h.verification.consume.mockResolvedValueOnce('u-1');
      (h.sessions.revokeAllForUser as jest.Mock).mockRejectedValueOnce(new Error('revoke failed'));

      await expect(
        h.svc.resetPassword('tok'.repeat(8), 'a-brand-new-passphrase', ctx),
      ).rejects.toThrow();

      // The completion audit is written AFTER revocation in the same tx, so a
      // revocation failure must prevent it — proving the two are atomic.
      expect(h.audit.record).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: 'PASSWORD_RESET_COMPLETED' }),
        expect.anything(),
      );
    });

    it('clears lockout state so the user can log in with the new password', async () => {
      // Regression: the most common reason to reset a password is that the
      // user got locked out. If the reset doesn't clear failedLoginCount and
      // lockedUntil, the very next login — with the NEW password — throws
      // AUTH_ACCOUNT_LOCKED. Users reported seeing "Unauthorized Exception"
      // in the UI right after "Password updated". This test pins that the
      // reset includes the lockout reset in the same update.
      const h = makeHarness();
      h.verification.consume.mockResolvedValueOnce('u-1');

      await h.svc.resetPassword('tok'.repeat(8), 'a-brand-new-passphrase', ctx);

      expect(h.fakeTx.user.update).toHaveBeenCalledWith({
        where: { id: 'u-1' },
        data: expect.objectContaining({
          passwordHash: '$argon2id$hashed',
          failedLoginCount: 0,
          lockedUntil: null,
        }),
      });
    });

    it('rejects with a stable code when the token is invalid / used / expired', async () => {
      const h = makeHarness();
      h.verification.consume.mockResolvedValueOnce(null);
      await expect(h.svc.resetPassword('bad', 'new-password-12', ctx)).rejects.toThrow();
      expect(h.sessions.revokeAllForUser).not.toHaveBeenCalled();
    });
  });

  describe('refresh', () => {
    // Sprint 01 hardening: refresh must load the current user and reject
    // any account that is no longer in good standing, so a stolen or
    // still-live refresh token cannot mint fresh access tokens for a
    // deleted / deactivated / suspended / locked user. All bad states
    // collapse to the same stable AUTH_REFRESH_INVALID code so refresh
    // never leaks *why* the account is gone — the client re-logs in and
    // login surfaces the precise reason.
    const refreshParams = {
      refreshTokenRaw: 'r'.repeat(43),
      device: ctx.device,
      requestId: ctx.requestId,
    };

    function primeGoodStanding(h: ReturnType<typeof makeHarness>) {
      h.sessions.peekByRefreshRaw.mockResolvedValue({ userId: 'u-1' } as never);
      h.sessions.rotate.mockResolvedValue({
        session: { id: 's-2', userId: 'u-1' },
        access: { token: 'a', jti: 'j', ttlSeconds: 900, expiresAt: new Date() },
        refresh: { raw: 'r2', hash: 'h2', expiresAt: new Date() },
      } as never);
    }

    it('rotates for a user in good standing (ACTIVE, not deleted)', async () => {
      const h = makeHarness();
      primeGoodStanding(h);
      h.users.findById.mockResolvedValue(makeUser({ id: 'u-1', status: 'ACTIVE' }));
      const out = await h.svc.refresh(refreshParams);
      expect(out.userId).toBe('u-1');
      expect(h.sessions.rotate).toHaveBeenCalledTimes(1);
    });

    it('rejects when the user no longer exists', async () => {
      const h = makeHarness();
      primeGoodStanding(h);
      h.users.findById.mockResolvedValue(null);
      await expect(h.svc.refresh(refreshParams)).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'AUTH_REFRESH_INVALID' }),
      });
      expect(h.sessions.rotate).not.toHaveBeenCalled();
    });

    it('rejects a soft-deleted user (deletedAt set)', async () => {
      const h = makeHarness();
      primeGoodStanding(h);
      h.users.findById.mockResolvedValue(makeUser({ id: 'u-1', deletedAt: new Date() }));
      await expect(h.svc.refresh(refreshParams)).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'AUTH_REFRESH_INVALID' }),
      });
      expect(h.sessions.rotate).not.toHaveBeenCalled();
    });

    it('rejects a deactivated user (isActive=false)', async () => {
      const h = makeHarness();
      primeGoodStanding(h);
      h.users.findById.mockResolvedValue(makeUser({ id: 'u-1', isActive: false }));
      await expect(h.svc.refresh(refreshParams)).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'AUTH_REFRESH_INVALID' }),
      });
      expect(h.sessions.rotate).not.toHaveBeenCalled();
    });

    it('rejects a SUSPENDED user', async () => {
      const h = makeHarness();
      primeGoodStanding(h);
      h.users.findById.mockResolvedValue(makeUser({ id: 'u-1', status: 'SUSPENDED' }));
      await expect(h.svc.refresh(refreshParams)).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'AUTH_REFRESH_INVALID' }),
      });
      expect(h.sessions.rotate).not.toHaveBeenCalled();
    });

    it('rejects a LOCKED user', async () => {
      const h = makeHarness();
      primeGoodStanding(h);
      h.users.findById.mockResolvedValue(makeUser({ id: 'u-1', status: 'LOCKED' }));
      await expect(h.svc.refresh(refreshParams)).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'AUTH_REFRESH_INVALID' }),
      });
      expect(h.sessions.rotate).not.toHaveBeenCalled();
    });
  });

  describe('logout / logoutAll', () => {
    it('audits and disconnects once when a browser retries after a lost response', async () => {
      const h = makeHarness();
      const cookies = { access: null, refresh: 'opaque' };
      h.sessions.findBrowserLogoutSession.mockResolvedValue({
        id: 'sess-1',
        userId: 'u-1',
      });
      h.sessions.revokeById.mockResolvedValueOnce(['sess-1']).mockResolvedValueOnce([]);
      await h.svc.logoutBrowser(cookies, ctx);
      await h.svc.logoutBrowser(cookies, ctx);
      expect(h.sessions.findBrowserLogoutSession).toHaveBeenCalledWith(cookies);
      expect(h.sessions.revokeById).toHaveBeenCalledWith('sess-1', h.fakeTx);
      expect(h.audit.record).toHaveBeenCalledTimes(1);
      expect(h.securityEvents.emitSessionRevoked).toHaveBeenCalledTimes(1);
      expect(h.securityEvents.emitAllSessionsRevoked).not.toHaveBeenCalled();
      expect(h.sessions.rotate).not.toHaveBeenCalled();
    });

    it('logout revokes the current session and audits LOGOUT', async () => {
      const h = makeHarness();
      await h.svc.logout('u-1', 'sess-1', ctx);
      // D-2: the revoke and the audit row now share one transaction, so the
      // repository call carries the tx handle.
      expect(h.sessions.revokeById).toHaveBeenCalledWith('sess-1', expect.anything());
      expect(h.audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'LOGOUT',
          userId: 'u-1',
          metadata: { sessionId: 'sess-1' },
        }),
        expect.anything(),
      );
    });

    // D-2/D-4: sockets attached to the logged-out session must be torn down
    // after commit — they have no per-message re-auth and would otherwise
    // keep receiving events for a session that no longer exists.
    it('logout publishes a post-commit teardown for ONLY that session', async () => {
      const h = makeHarness();
      await h.svc.logout('u-1', 'sess-1', ctx);
      expect(h.securityEvents.emitSessionRevoked).toHaveBeenCalledWith({
        userId: 'u-1',
        sessionId: 'sess-1',
      });
      // Must NOT nuke the user's other sessions.
      expect(h.securityEvents.emitAllSessionsRevoked).not.toHaveBeenCalled();
    });

    it('logout-all publishes a whole-user teardown', async () => {
      const h = makeHarness();
      await h.svc.logoutAll('u-1', ctx);
      expect(h.securityEvents.emitAllSessionsRevoked).toHaveBeenCalledWith({
        userId: 'u-1',
        reason: 'logout-all',
      });
    });

    it('logoutAll revokes all sessions and returns the count', async () => {
      const h = makeHarness();
      h.sessions.revokeAllForUser.mockResolvedValueOnce(4);
      await expect(h.svc.logoutAll('u-1', ctx)).resolves.toBe(4);
      // D-2: revoke + audit now commit together, so the audit call carries
      // the transaction handle and records how many sessions were killed.
      expect(h.audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'LOGOUT_ALL',
          userId: 'u-1',
          metadata: { revokedSessionCount: 4 },
        }),
        expect.anything(),
      );
    });
  });
});

describe('R04 authentication transaction boundaries', () => {
  it('returns credential failure only AFTER its bookkeeping transaction commits', async () => {
    const h = makeHarness();
    h.users.findByEmail.mockResolvedValue(makeUser());
    h.passwords.verify.mockResolvedValue(false);
    let committed = false;
    jest.spyOn(h.tx, 'run').mockImplementation(async (fn) => {
      const result = await fn(h.fakeTx as never);
      committed = true;
      return result;
    });
    await expect(h.svc.login({ email: 'ada@example.com', password: 'wrong' }, ctx)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(committed).toBe(true);
    expect(h.attempts.recordFailure).toHaveBeenCalledWith('u-1', h.fakeTx);
  });

  it.each([
    { status: 'SUSPENDED' as const },
    { status: 'LOCKED' as const },
    { status: 'DELETED' as const },
    { deletedAt: new Date() },
    { isActive: false },
  ])('verification cannot reactivate a restricted account: %p', async (override) => {
    const h = makeHarness();
    h.verification.consume.mockResolvedValue('u-1');
    h.otp.verifyForLogin.mockResolvedValue({
      consumed: { userId: 'u-1', purpose: 'REGISTRATION_OTP' },
    });
    h.users.findById.mockResolvedValue(makeUser({ emailVerifiedAt: null, ...override }));
    await expect(h.svc.verifyEmail('t'.repeat(32), ctx)).rejects.toThrow();
    await expect(h.svc.verifyOtp('challenge', '123456', ctx)).rejects.toThrow();
    expect(h.fakeTx.user.updateMany).not.toHaveBeenCalled();
    expect(h.sessions.createForLogin).not.toHaveBeenCalled();
  });

  it('a suspension racing activation cannot be overwritten by verification', async () => {
    const h = makeHarness();
    h.verification.consume.mockResolvedValue('u-1');
    h.users.findById.mockResolvedValue(makeUser({ emailVerifiedAt: null }));
    h.fakeTx.user.updateMany.mockResolvedValue({ count: 0 });
    await expect(h.svc.verifyEmail('t'.repeat(32), ctx)).rejects.toThrow();
    expect(h.audit.record).not.toHaveBeenCalled();
  });

  it('resend delivers only after the token and audit transaction has returned', async () => {
    const h = makeHarness();
    h.users.findByEmail.mockResolvedValue(makeUser({ emailVerifiedAt: null }));
    let committed = false;
    jest.spyOn(h.tx, 'run').mockImplementation(async (fn) => {
      const result = await fn(h.fakeTx as never);
      committed = true;
      return result;
    });
    let committedAtDelivery = false;
    h.mail.send.mockImplementation(async () => {
      committedAtDelivery = committed;
    });
    await h.svc.resendVerification('ada@example.com', ctx);
    expect(h.mail.send).toHaveBeenCalledTimes(1);
    expect(committedAtDelivery).toBe(true);
  });

  it('resend keeps delivery failures private and retains the neutral response', async () => {
    const h = makeHarness();
    h.users.findByEmail.mockResolvedValue(makeUser({ emailVerifiedAt: null }));
    h.mail.send.mockRejectedValue(new Error('Synthetic transport failure'));
    await expect(h.svc.resendVerification('ada@example.com', ctx)).resolves.toBeUndefined();
  });
});

describe('R04 concurrent identity and error boundaries', () => {
  it('only the email uniqueness constraint gets a neutral duplicate envelope', async () => {
    const input = {
      email: 'reserved@example.test',
      password: 'test-password-long',
      firstName: 'A',
      lastName: 'B',
      legalAcceptance,
    };
    const h = makeHarness();
    h.users.findByEmail.mockResolvedValue(null);
    h.users.create.mockRejectedValue({ code: 'P2002', meta: { target: ['email'] } });
    await expect(h.svc.register(input, ctx)).resolves.toMatchObject({ codeLength: 6 });
    h.users.create.mockRejectedValue({ code: 'P2002', meta: { target: ['other_field'] } });
    await expect(h.svc.register(input, ctx)).rejects.toMatchObject({ code: 'P2002' });
    expect(h.sessions.createForLogin).not.toHaveBeenCalled();
  });

  it('re-reads the account after locking before checking its password', async () => {
    const h = makeHarness();
    h.users.findByEmail
      .mockResolvedValueOnce(makeUser({ passwordHash: 'old-hash' }))
      .mockResolvedValueOnce(makeUser({ passwordHash: 'new-hash' }));
    h.passwords.verify.mockResolvedValue(false);
    await expect(
      h.svc.login({ email: 'ada@example.com', password: 'old-password' }, ctx),
    ).rejects.toThrow();
    expect(h.passwords.verify).toHaveBeenCalledWith('new-hash', 'old-password');
    expect(h.fakeTx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('reset invalidates outstanding challenges in the same transaction as sessions', async () => {
    const h = makeHarness();
    h.verification.consume.mockResolvedValue('u-1');
    await h.svc.resetPassword('opaque-recovery-token', 'replacement-password', ctx);
    expect(h.verification.revokeOutstandingForUser).toHaveBeenCalledWith('u-1', h.fakeTx);
    expect(h.sessions.revokeAllForUser).toHaveBeenCalledWith('u-1', h.fakeTx);
  });
});

it('R04 commits an OTP rejection verdict before returning its public error', async () => {
  const h = makeHarness();
  const { BadRequestException } = await import('@nestjs/common');
  h.otp.verifyForLogin.mockResolvedValue({
    rejection: new BadRequestException({ code: 'AUTH_OTP_INVALID' }),
  });
  let committed = false;
  jest.spyOn(h.tx, 'run').mockImplementation(async (fn) => {
    const result = await fn(h.fakeTx as never);
    committed = true;
    return result;
  });
  await expect(h.svc.verifyOtp('fixture-challenge', '123456', ctx)).rejects.toMatchObject({
    response: { code: 'AUTH_OTP_INVALID' },
  });
  expect(committed).toBe(true);
  expect(h.sessions.createForLogin).not.toHaveBeenCalled();
});

describe('WhatsApp authentication', () => {
  const phoneNumber = '+966501234567';
  const registration = {
    phoneNumber,
    password: 'a-reasonable-passphrase',
    firstName: 'Ada',
    lastName: 'Lovelace',
    legalAcceptance,
  };
  const phoneUser = (overrides: Partial<User> = {}) =>
    makeUser({
      email: null,
      emailVerifiedAt: null,
      phoneNumber,
      phoneVerifiedAt: new Date(),
      ...overrides,
    });

  it('registers a phone-only identity and queues the code for that exact phone number', async () => {
    const h = makeHarness();
    h.channels.getChannel.mockResolvedValue('whatsapp');
    h.users.findByPhoneNumber.mockResolvedValue(null);
    h.users.create.mockResolvedValue(
      phoneUser({ status: 'PENDING_VERIFICATION', phoneVerifiedAt: null }),
    );
    jest.spyOn(h.delivery, 'dispatch').mockResolvedValue(undefined);

    const result = await h.svc.register(registration, ctx);

    expect(h.users.create).toHaveBeenCalledWith(
      expect.objectContaining({
        email: null,
        phoneNumber,
      }),
      h.fakeTx,
    );
    expect(h.users.findByEmail).not.toHaveBeenCalled();
    expect(h.otp.issue).toHaveBeenCalledWith(
      'u-1',
      'REGISTRATION_OTP',
      h.fakeTx,
      { channel: 'whatsapp', destination: phoneNumber },
      h.preparedOtp,
    );
    expect(h.delivery.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: 'whatsapp',
        destination: phoneNumber,
        purpose: 'REGISTRATION_OTP',
      }),
      h.fakeTx,
    );
    expect(result).toMatchObject({ channel: 'whatsapp', codeLength: 6 });
    expect(result.maskedDestination).not.toBe(phoneNumber);
    expect(h.sessions.createForLogin).not.toHaveBeenCalled();
  });

  it('returns the same challenge shape for a duplicate phone without sending another code', async () => {
    const h = makeHarness();
    h.channels.getChannel.mockResolvedValue('whatsapp');
    h.users.findByPhoneNumber.mockResolvedValue(phoneUser());

    await expect(h.svc.register(registration, ctx)).resolves.toMatchObject({
      channel: 'whatsapp',
      codeLength: 6,
      expiresInSeconds: 300,
    });
    expect(h.users.create).not.toHaveBeenCalled();
    expect(h.delivery.enqueue).not.toHaveBeenCalled();
    expect(h.delivery.dispatch).not.toHaveBeenCalled();
  });

  describe('pending registration recovery', () => {
    const pendingUser = (overrides: Partial<User> = {}) =>
      phoneUser({ status: 'PENDING_VERIFICATION', phoneVerifiedAt: null, ...overrides });

    it('issues a fresh challenge for the same pending account after current-password proof without changing its identity', async () => {
      const h = withSignupRecords(makeHarness());
      const pending = pendingUser({ failedLoginCount: 2 });
      h.channels.getChannel.mockResolvedValue('whatsapp');
      h.users.findByPhoneNumber.mockResolvedValue(pending);
      h.passwords.verify.mockResolvedValue(true);
      let committed = false;
      jest.spyOn(h.tx, 'run').mockImplementation(async (fn) => {
        const result = await fn(h.fakeTx as never);
        expect(h.delivery.dispatch).not.toHaveBeenCalled();
        committed = true;
        return result;
      });
      jest.spyOn(h.delivery, 'dispatch').mockImplementation(async () => {
        expect(committed).toBe(true);
      });

      const result = await h.svc.register(
        { ...registration, firstName: 'Replacement', lastName: 'Profile' },
        ctx,
      );

      expect(result).toMatchObject({
        challengeId: 'chal-fake',
        channel: 'whatsapp',
        codeLength: 6,
        expiresInSeconds: 300,
      });
      expect(result.maskedDestination).not.toBe(phoneNumber);
      expect(h.passwords.verify).toHaveBeenCalledWith(pending.passwordHash, registration.password);
      expect(h.otp.issue).toHaveBeenCalledWith(
        pending.id,
        'REGISTRATION_OTP',
        h.fakeTx,
        { channel: 'whatsapp', destination: phoneNumber },
        h.preparedOtp,
      );
      expect(h.delivery.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: pending.id,
          channel: 'whatsapp',
          destination: phoneNumber,
          purpose: 'REGISTRATION_OTP',
        }),
        h.fakeTx,
      );
      expect(h.audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'USER_REGISTERED',
          userId: pending.id,
          metadata: { outcome: 'verification-restarted' },
        }),
        h.fakeTx,
      );
      expect(h.users.create).not.toHaveBeenCalled();
      expect(h.users.assignRole).not.toHaveBeenCalled();
      expect(h.fakeTx.user.update).not.toHaveBeenCalled();
      expect(h.fakeTx.user.updateMany).not.toHaveBeenCalled();
      expect(h.fakeTx.userLegalAcceptance.createMany).not.toHaveBeenCalled();
      expect(h.passwords.hash).not.toHaveBeenCalled();
      expect(h.attempts.recordSuccess).not.toHaveBeenCalled();
      expect(h.attempts.recordFailure).not.toHaveBeenCalled();
      expect(h.sessions.createForLogin).not.toHaveBeenCalled();
      expect(h.delivery.dispatch).toHaveBeenCalledTimes(1);
    });

    it('checks the latest password after acquiring the account lock', async () => {
      const h = makeHarness();
      h.channels.getChannel.mockResolvedValue('whatsapp');
      h.users.findByPhoneNumber
        .mockResolvedValueOnce(pendingUser({ passwordHash: 'old-hash' }))
        .mockImplementationOnce(async () => {
          expect(h.fakeTx.$queryRaw).toHaveBeenCalledTimes(1);
          return pendingUser({ passwordHash: 'new-hash' });
        });
      h.passwords.verify.mockResolvedValue(false);

      const result = await h.svc.register(registration, ctx);

      expect(h.passwords.verify).toHaveBeenCalledWith('new-hash', registration.password);
      expect(result.challengeId).not.toBe('chal-fake');
      expect(h.otp.issue).not.toHaveBeenCalled();
      expect(h.delivery.enqueue).not.toHaveBeenCalled();
      expect(h.delivery.dispatch).not.toHaveBeenCalled();
    });

    it.each([
      ['active', { status: 'ACTIVE' }],
      ['suspended', { status: 'SUSPENDED' }],
      ['locked status', { status: 'LOCKED' }],
      ['inactive', { isActive: false }],
      ['deleted', { deletedAt: new Date() }],
      ['verified phone', { phoneVerifiedAt: new Date() }],
      ['missing password', { passwordHash: null }],
    ] as Array<[string, Partial<User>]>)(
      'keeps %s accounts neutral even with a matching password',
      async (_name, changes) => {
        const h = makeHarness();
        h.channels.getChannel.mockResolvedValue('whatsapp');
        h.users.findByPhoneNumber.mockResolvedValue(pendingUser(changes));
        h.passwords.verify.mockResolvedValue(true);

        const result = await h.svc.register(registration, ctx);

        expect(result).toMatchObject({ channel: 'whatsapp', codeLength: 6, expiresInSeconds: 300 });
        expect(result.challengeId).not.toBe('chal-fake');
        expect(h.passwords.verify).toHaveBeenCalledTimes(1);
        expect(h.otp.issue).not.toHaveBeenCalled();
        expect(h.delivery.enqueue).not.toHaveBeenCalled();
        expect(h.users.create).not.toHaveBeenCalled();
        expect(h.fakeTx.user.update).not.toHaveBeenCalled();
        expect(h.sessions.createForLogin).not.toHaveBeenCalled();
      },
    );

    it('does not bypass an existing lockout or the verification policy', async () => {
      for (const requireVerification of [true, false]) {
        const h = makeHarness(requireVerification);
        h.channels.getChannel.mockResolvedValue('whatsapp');
        h.users.findByPhoneNumber.mockResolvedValue(pendingUser());
        h.passwords.verify.mockResolvedValue(true);
        h.attempts.isLocked.mockReturnValue(requireVerification);

        const result = await h.svc.register(registration, ctx);

        expect(result.challengeId).not.toBe('chal-fake');
        expect(h.passwords.verify).toHaveBeenCalledTimes(1);
        expect(h.otp.issue).not.toHaveBeenCalled();
        expect(h.delivery.enqueue).not.toHaveBeenCalled();
        expect(h.fakeTx.user.update).not.toHaveBeenCalled();
        expect(h.attempts.recordSuccess).not.toHaveBeenCalled();
      }
    });

    it.each([
      ['removed', null],
      ['reassigned', pendingUser({ id: 'new-owner' })],
      ['changed phone', pendingUser({ phoneNumber: '+966509999999' })],
      ['already verified', pendingUser({ status: 'ACTIVE', phoneVerifiedAt: new Date() })],
    ] as Array<[string, User | null]>)(
      'does not restart a registration %s while waiting for its account lock',
      async (_name, current) => {
        const h = makeHarness();
        h.channels.getChannel.mockResolvedValue('whatsapp');
        h.users.findByPhoneNumber
          .mockResolvedValueOnce(pendingUser())
          .mockResolvedValueOnce(current);
        h.passwords.verify.mockResolvedValue(true);

        const result = await h.svc.register(registration, ctx);

        expect(result.challengeId).not.toBe('chal-fake');
        expect(h.passwords.verify).toHaveBeenCalledWith(
          current?.id === 'u-1' ? current.passwordHash : null,
          registration.password,
        );
        expect(h.otp.issue).not.toHaveBeenCalled();
        expect(h.delivery.enqueue).not.toHaveBeenCalled();
        expect(h.users.create).not.toHaveBeenCalled();
      },
    );

    it('does not dispatch a recovery when its durable delivery cannot commit', async () => {
      const h = withSignupRecords(makeHarness());
      h.channels.getChannel.mockResolvedValue('whatsapp');
      h.users.findByPhoneNumber.mockResolvedValue(pendingUser());
      h.passwords.verify.mockResolvedValue(true);
      jest.spyOn(h.delivery, 'enqueue').mockRejectedValue(new Error('Synthetic outbox failure'));

      await expect(h.svc.register(registration, ctx)).rejects.toThrow('Synthetic outbox failure');

      expect(h.delivery.dispatch).not.toHaveBeenCalled();
      expect(h.sessions.createForLogin).not.toHaveBeenCalled();
    });

    it('rejects a policy switch before the transaction can recover or create an account', async () => {
      const h = makeHarness();
      h.channels.getChannel.mockResolvedValueOnce('whatsapp').mockResolvedValueOnce('email');

      await expect(h.svc.register(registration, ctx)).rejects.toMatchObject({
        response: { code: 'AUTH_CHANNEL_CHANGED' },
      });

      expect(h.users.findByPhoneNumber).not.toHaveBeenCalled();
      expect(h.users.create).not.toHaveBeenCalled();
      expect(h.otp.issue).not.toHaveBeenCalled();
      expect(h.delivery.enqueue).not.toHaveBeenCalled();
    });
  });

  it('treats a racing phone uniqueness collision as a neutral duplicate', async () => {
    const h = makeHarness();
    h.channels.getChannel.mockResolvedValue('whatsapp');
    h.users.findByPhoneNumber.mockResolvedValue(null);
    h.users.create.mockRejectedValue({ code: 'P2002', meta: { target: ['phoneNumber'] } });
    await expect(h.svc.register(registration, ctx)).resolves.toMatchObject({
      channel: 'whatsapp',
      codeLength: 6,
    });
    expect(h.delivery.dispatch).not.toHaveBeenCalled();
  });

  it('rejects a stale registration form before lookup when the administrator changed channel', async () => {
    const h = makeHarness();
    await expect(h.svc.register(registration, ctx)).rejects.toMatchObject({
      response: { code: 'AUTH_CHANNEL_CHANGED' },
    });
    expect(h.users.findByPhoneNumber).not.toHaveBeenCalled();
    expect(h.users.create).not.toHaveBeenCalled();
  });

  it.each([
    { password: 'a-reasonable-passphrase' },
    { email: 'ada@example.com', phoneNumber, password: 'a-reasonable-passphrase' },
    { phoneNumber: '0501234567', password: 'a-reasonable-passphrase' },
  ])('refuses an ambiguous or malformed login identity: %p', async (input) => {
    const h = makeHarness();
    await expect(h.svc.login(input, ctx)).rejects.toThrow();
    expect(h.users.findByEmail).not.toHaveBeenCalled();
    expect(h.users.findByPhoneNumber).not.toHaveBeenCalled();
  });

  it('returns a neutral envelope for an unverified phone even when email is verified', async () => {
    const h = makeHarness();
    h.channels.getChannel.mockResolvedValue('whatsapp');
    h.users.findByPhoneNumber.mockResolvedValue(makeUser({ phoneNumber, phoneVerifiedAt: null }));
    await expect(h.svc.login({ phoneNumber }, ctx)).resolves.toMatchObject({
      challengeId: expect.stringMatching(/^wa_login_[A-Za-z0-9_-]{32}$/u),
      channel: 'whatsapp',
      codeLength: 6,
      expiresInSeconds: 300,
    });
    expect(h.otp.issue).not.toHaveBeenCalled();
    expect(h.passwords.verify).not.toHaveBeenCalled();
    expect(h.delivery.enqueue).not.toHaveBeenCalled();
  });

  it('logs in a verified phone-only account without consulting email or issuing a session early', async () => {
    const h = makeHarness();
    h.channels.getChannel.mockResolvedValue('whatsapp');
    h.users.findByPhoneNumber.mockResolvedValue(phoneUser());
    jest.spyOn(h.delivery, 'dispatch').mockResolvedValue(undefined);

    await expect(h.svc.login({ phoneNumber }, ctx)).resolves.toMatchObject({ channel: 'whatsapp' });
    expect(h.otp.issue).toHaveBeenCalledWith(
      'u-1',
      'LOGIN_OTP',
      h.fakeTx,
      { channel: 'whatsapp', destination: phoneNumber },
      h.preparedOtp,
    );
    expect(h.otp.prepare).toHaveBeenCalledWith('LOGIN_OTP', {
      channel: 'whatsapp',
      destination: phoneNumber,
    });
    expect(h.passwords.verify).not.toHaveBeenCalled();
    expect(h.attempts.recordSuccess).not.toHaveBeenCalled();
    expect(h.users.findByEmail).not.toHaveBeenCalled();
    expect(h.sessions.createForLogin).not.toHaveBeenCalled();
  });

  it('rejects email login before lookup after the administrator selects WhatsApp', async () => {
    const h = makeHarness();
    h.channels.getChannel.mockResolvedValue('whatsapp');
    h.users.findByEmail.mockResolvedValue(makeUser());
    h.passwords.verify.mockResolvedValue(true);

    await expect(
      h.svc.login({ email: 'ada@example.com', password: registration.password }, ctx),
    ).rejects.toMatchObject({ response: { code: 'AUTH_CHANNEL_CHANGED' } });
    expect(h.users.findByEmail).not.toHaveBeenCalled();
    expect(h.passwords.verify).not.toHaveBeenCalled();
    expect(h.delivery.enqueue).not.toHaveBeenCalled();
  });

  it.each([
    { selected: 'whatsapp' as const, submitted: 'email' },
    { selected: 'email' as const, submitted: 'phone' },
  ])(
    'refuses an alternate method even when both account contacts are verified: %p',
    async ({ selected, submitted }) => {
      const h = makeHarness();
      h.channels.getChannel.mockResolvedValue(selected);
      const user = makeUser({ phoneNumber, phoneVerifiedAt: new Date() });
      h.users.findByEmail.mockResolvedValue(user);
      h.users.findByPhoneNumber.mockResolvedValue(user);
      h.passwords.verify.mockResolvedValue(true);
      jest.spyOn(h.delivery, 'dispatch').mockResolvedValue(undefined);
      const input =
        submitted === 'email'
          ? { email: 'ada@example.com', password: registration.password }
          : { phoneNumber };
      await expect(h.svc.login(input, ctx)).rejects.toMatchObject({
        response: { code: 'AUTH_CHANNEL_CHANGED' },
      });
      expect(h.users.findByEmail).not.toHaveBeenCalled();
      expect(h.users.findByPhoneNumber).not.toHaveBeenCalled();
      expect(h.passwords.verify).not.toHaveBeenCalled();
      expect(h.delivery.enqueue).not.toHaveBeenCalled();
    },
  );

  it('verifies the phone without falsely marking an email verified', async () => {
    const h = makeHarness();
    h.otp.verifyForLogin.mockResolvedValue({
      consumed: {
        userId: 'u-1',
        purpose: 'REGISTRATION_OTP',
        channel: 'whatsapp',
        destination: phoneNumber,
      },
    });
    h.users.findById
      .mockResolvedValueOnce(phoneUser({ status: 'PENDING_VERIFICATION', phoneVerifiedAt: null }))
      .mockResolvedValueOnce(phoneUser());
    h.sessions.createForLogin.mockResolvedValue({ session: { id: 'session-phone' } } as never);

    await h.svc.verifyOtp('bound-challenge', '123456', ctx);

    const data = h.fakeTx.user.updateMany.mock.calls[0]![0].data;
    expect(h.fakeTx.outboxEvent.createMany).toHaveBeenCalledTimes(1);
    expect(h.fakeTx.outboxEvent.createMany.mock.calls[0][0].data.payload).toEqual({
      event: 'registered',
      userId: 'u-1',
      registeredAs: 'customer',
    });
    expect(data.phoneVerifiedAt).toBeInstanceOf(Date);
    expect(data).not.toHaveProperty('emailVerifiedAt');
    expect(h.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'PHONE_VERIFIED',
        metadata: expect.objectContaining({ channel: 'whatsapp' }),
      }),
      h.fakeTx,
    );
    expect(h.sessions.createForLogin).toHaveBeenCalledTimes(1);
  });

  it('refuses a code when its bound contact no longer belongs to the account', async () => {
    const h = makeHarness();
    h.otp.verifyForLogin.mockResolvedValue({
      consumed: {
        userId: 'u-1',
        purpose: 'REGISTRATION_OTP',
        channel: 'whatsapp',
        destination: phoneNumber,
      },
    });
    h.users.findById.mockResolvedValue(phoneUser({ phoneNumber: '+966509876543' }));
    await expect(h.svc.verifyOtp('bound-challenge', '123456', ctx)).rejects.toMatchObject({
      response: { code: 'AUTH_OTP_INVALID' },
    });
    expect(h.fakeTx.user.updateMany).not.toHaveBeenCalled();
    expect(h.sessions.createForLogin).not.toHaveBeenCalled();
  });

  it('resends to the challenge channel after an administrator switches the platform default', async () => {
    const h = makeHarness();
    h.channels.getChannel.mockResolvedValue('email');
    h.users.findById.mockResolvedValue(phoneUser());
    h.otp.resend.mockResolvedValue({
      userId: 'u-1',
      purpose: 'LOGIN_OTP',
      rawCode: '123456',
      expiresInSeconds: 300,
      channel: 'whatsapp',
      destination: phoneNumber,
    });
    jest.spyOn(h.delivery, 'dispatch').mockResolvedValue(undefined);

    await h.svc.resendOtp('bound-challenge', ctx);

    expect(h.delivery.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: 'whatsapp',
        destination: phoneNumber,
      }),
      h.fakeTx,
    );
    expect(h.channels.getChannel).not.toHaveBeenCalled();
    expect(h.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'OTP_RESENT',
        metadata: expect.objectContaining({ channel: 'whatsapp' }),
      }),
      h.fakeTx,
    );
  });
});

describe('WhatsApp recovery and contact enrollment', () => {
  const phoneNumber = '+966501234567';
  const phoneUser = () =>
    makeUser({ email: null, emailVerifiedAt: null, phoneNumber, phoneVerifiedAt: new Date() });

  it('does not issue recovery for unknown or unverified phone numbers', async () => {
    const h = makeHarness();
    h.users.findByPhoneNumber.mockResolvedValue(null);
    const unknown = await h.svc.forgotPasswordOtp(phoneNumber, ctx);
    h.users.findByPhoneNumber.mockResolvedValue(makeUser({ phoneNumber, phoneVerifiedAt: null }));
    const unverified = await h.svc.forgotPasswordOtp(phoneNumber, ctx);
    expect(unknown).toMatchObject({ channel: 'whatsapp', codeLength: 6, expiresInSeconds: 300 });
    expect(unverified).toMatchObject({ channel: 'whatsapp', codeLength: 6, expiresInSeconds: 300 });
    expect(unknown.challengeId).toMatch(/^wa_reset_[A-Za-z0-9_-]{32}$/u);
    expect(unverified.challengeId).toMatch(/^wa_reset_[A-Za-z0-9_-]{32}$/u);
    expect(unknown.challengeId).not.toBe(unverified.challengeId);
    expect(h.otp.issue).not.toHaveBeenCalled();
    expect(h.delivery.enqueue).not.toHaveBeenCalled();
  });

  it('does not recover a different account if phone ownership changed while waiting for its lock', async () => {
    const h = makeHarness();
    h.users.findByPhoneNumber
      .mockResolvedValueOnce(phoneUser())
      .mockResolvedValueOnce({ ...phoneUser(), id: 'u-new-owner' });
    await expect(h.svc.forgotPasswordOtp(phoneNumber, ctx)).resolves.toMatchObject({
      channel: 'whatsapp',
    });
    expect(h.otp.prepare).toHaveBeenCalledWith('PASSWORD_RESET_OTP', {
      channel: 'whatsapp',
      destination: phoneNumber,
    });
    expect(h.otp.issue).not.toHaveBeenCalled();
    expect(h.delivery.enqueue).not.toHaveBeenCalled();
  });

  it('sends recovery only after its code and audit have committed', async () => {
    const h = makeHarness();
    h.users.findByPhoneNumber.mockResolvedValue(phoneUser());
    let committed = false;
    jest.spyOn(h.tx, 'run').mockImplementation(async (fn) => {
      const result = await fn(h.fakeTx as never);
      committed = true;
      return result;
    });
    let committedAtDelivery = false;
    jest.spyOn(h.delivery, 'dispatch').mockImplementation(async () => {
      committedAtDelivery = committed;
    });
    await expect(h.svc.forgotPasswordOtp(phoneNumber, ctx)).resolves.toMatchObject({
      channel: 'whatsapp',
    });
    expect(h.otp.issue).toHaveBeenCalledWith(
      'u-1',
      'PASSWORD_RESET_OTP',
      h.fakeTx,
      { channel: 'whatsapp', destination: phoneNumber },
      h.preparedOtp,
    );
    expect(committedAtDelivery).toBe(true);
    expect(h.sessions.createForLogin).not.toHaveBeenCalled();
  });

  it('keeps provider failure private on recovery and returns a usable challenge', async () => {
    const h = makeHarness();
    h.users.findByPhoneNumber.mockResolvedValue(phoneUser());
    jest.spyOn(h.delivery, 'dispatch').mockRejectedValue(new Error('Synthetic provider outage'));
    await expect(h.svc.forgotPasswordOtp(phoneNumber, ctx)).resolves.toMatchObject({
      challengeId: 'chal-fake',
      channel: 'whatsapp',
    });
  });

  it('resends marked recovery after commit without waiting for provider latency', async () => {
    const h = makeHarness();
    const challengeId = `wa_reset_${'a'.repeat(32)}`;
    h.users.findById.mockResolvedValue(phoneUser());
    h.otp.resend.mockResolvedValue({
      rawCode: '654321',
      userId: 'u-1',
      purpose: 'PASSWORD_RESET_OTP',
      channel: 'whatsapp',
      destination: phoneNumber,
      expiresInSeconds: 300,
    });
    let finishDelivery!: () => void;
    const delivery = new Promise<void>((resolve) => {
      finishDelivery = resolve;
    });
    let committed = false;
    jest.spyOn(h.tx, 'run').mockImplementation(async (fn) => {
      const result = await fn(h.fakeTx as never);
      expect(h.delivery.dispatch).not.toHaveBeenCalled();
      committed = true;
      return result;
    });
    jest.spyOn(h.delivery, 'dispatch').mockImplementation(() => {
      expect(committed).toBe(true);
      return delivery;
    });
    let acknowledged = false;
    const operation = h.svc.resendOtp(challengeId, ctx).then((value) => {
      acknowledged = true;
      return value;
    });
    try {
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(acknowledged).toBe(true);
      expect(h.delivery.dispatch).toHaveBeenCalledTimes(1);
      expect(h.sessions.createForLogin).not.toHaveBeenCalled();
    } finally {
      finishDelivery();
      await expect(operation).resolves.toEqual({ expiresInSeconds: 300 });
    }
  });

  it('resets a phone-only account, clears lockout and revokes sessions and other challenges atomically', async () => {
    const h = makeHarness();
    h.otp.verifyForPasswordReset.mockResolvedValue({
      consumed: {
        userId: 'u-1',
        purpose: 'PASSWORD_RESET_OTP',
        channel: 'whatsapp',
        destination: phoneNumber,
      },
    });
    h.users.findById.mockResolvedValue(phoneUser());

    await h.svc.resetPasswordOtp('recovery-challenge', '123456', 'replacement-password', ctx);

    expect(h.fakeTx.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'u-1' },
        data: expect.objectContaining({
          passwordHash: '$argon2id$hashed',
          failedLoginCount: 0,
          lockedUntil: null,
        }),
      }),
    );
    expect(h.sessions.revokeAllForUser).toHaveBeenCalledWith('u-1', h.fakeTx);
    expect(h.verification.revokeOutstandingForUser).toHaveBeenCalledWith('u-1', h.fakeTx);
    expect(h.securityEvents.emitAllSessionsRevoked).toHaveBeenCalledWith({
      userId: 'u-1',
      reason: 'password-reset',
    });
    expect(h.sessions.createForLogin).not.toHaveBeenCalled();
  });

  it('commits a wrong recovery code attempt before surfacing its error', async () => {
    const h = makeHarness();
    const { BadRequestException } = await import('@nestjs/common');
    h.otp.verifyForPasswordReset.mockResolvedValue({
      rejection: new BadRequestException({ code: 'AUTH_OTP_INVALID' }),
    });
    let committed = false;
    jest.spyOn(h.tx, 'run').mockImplementation(async (fn) => {
      const result = await fn(h.fakeTx as never);
      committed = true;
      return result;
    });
    await expect(
      h.svc.resetPasswordOtp('challenge', '123456', 'replacement-password', ctx),
    ).rejects.toMatchObject({ response: { code: 'AUTH_OTP_INVALID' } });
    expect(committed).toBe(true);
    expect(h.fakeTx.user.update).not.toHaveBeenCalled();
    expect(h.sessions.revokeAllForUser).not.toHaveBeenCalled();
  });

  it('does not publish revocation when the recovery transaction fails', async () => {
    const h = makeHarness();
    h.otp.verifyForPasswordReset.mockResolvedValue({
      consumed: {
        userId: 'u-1',
        purpose: 'PASSWORD_RESET_OTP',
        channel: 'whatsapp',
        destination: phoneNumber,
      },
    });
    h.users.findById.mockResolvedValue(phoneUser());
    h.sessions.revokeAllForUser.mockRejectedValue(new Error('Synthetic transaction failure'));
    await expect(
      h.svc.resetPasswordOtp('challenge', '123456', 'replacement-password', ctx),
    ).rejects.toThrow('Synthetic transaction failure');
    expect(h.securityEvents.emitAllSessionsRevoked).not.toHaveBeenCalled();
    expect(h.sessions.createForLogin).not.toHaveBeenCalled();
  });

  it('requires the current password before requesting a new phone proof', async () => {
    const h = makeHarness();
    h.users.findById.mockResolvedValue(makeUser());
    h.passwords.verify.mockResolvedValue(false);
    await expect(
      h.svc.requestPhoneEnrollment('u-1', phoneNumber, 'wrong-password', ctx),
    ).rejects.toMatchObject({ response: { code: 'AUTH_INVALID_CREDENTIALS' } });
    expect(h.attempts.recordFailure).toHaveBeenCalledWith('u-1', h.fakeTx);
    expect(h.delivery.enqueue).not.toHaveBeenCalled();
    expect(h.fakeTx.user.update).not.toHaveBeenCalled();
  });

  it('does not save the phone number until the enrollment challenge has been verified', async () => {
    const h = makeHarness();
    h.users.findById.mockResolvedValue(makeUser());
    h.users.findByPhoneNumber.mockResolvedValue(null);
    h.passwords.verify.mockResolvedValue(true);
    jest.spyOn(h.delivery, 'dispatch').mockResolvedValue(undefined);
    await h.svc.requestPhoneEnrollment('u-1', phoneNumber, 'current-password', ctx);
    expect(h.otp.issue).toHaveBeenCalledWith('u-1', 'PHONE_VERIFICATION_OTP', h.fakeTx, {
      channel: 'whatsapp',
      destination: phoneNumber,
    });
    expect(h.fakeTx.user.update).not.toHaveBeenCalled();
  });

  it('refuses to attach another account’s valid phone challenge', async () => {
    const h = makeHarness();
    h.otp.verifyForPhoneEnrollment.mockResolvedValue({
      consumed: {
        userId: 'u-other',
        purpose: 'PHONE_VERIFICATION_OTP',
        channel: 'whatsapp',
        destination: phoneNumber,
      },
    });
    await expect(
      h.svc.verifyPhoneEnrollment('u-1', 'challenge', '123456', ctx),
    ).rejects.toMatchObject({ response: { code: 'AUTH_OTP_INVALID' } });
    expect(h.fakeTx.user.update).not.toHaveBeenCalled();
  });

  it('stores a verified phone and invalidates old authentication challenges in the same transaction', async () => {
    const h = makeHarness();
    h.otp.verifyForPhoneEnrollment.mockResolvedValue({
      consumed: {
        userId: 'u-1',
        purpose: 'PHONE_VERIFICATION_OTP',
        channel: 'whatsapp',
        destination: phoneNumber,
      },
    });
    h.users.findById.mockResolvedValue(makeUser());
    await h.svc.verifyPhoneEnrollment('u-1', 'challenge', '123456', ctx);
    expect(h.fakeTx.user.update).toHaveBeenCalledWith({
      where: { id: 'u-1' },
      data: {
        phoneNumber,
        phoneVerifiedAt: expect.any(Date),
      },
    });
    expect(h.verification.revokeOutstandingForUser).toHaveBeenCalledWith('u-1', h.fakeTx);
    expect(h.sessions.createForLogin).not.toHaveBeenCalled();
  });
});

describe('unfinished registration recovery from phone login', () => {
  const phoneNumber = '+966501234567';
  const challengeId = `wa_login_${'r'.repeat(32)}`;

  function pendingHarness() {
    const h = makeHarness();
    const user = makeUser({
      email: null,
      emailVerifiedAt: null,
      phoneNumber,
      phoneVerifiedAt: null,
      status: 'PENDING_VERIFICATION',
    });
    h.channels.getChannel.mockResolvedValue('whatsapp');
    h.users.findByPhoneNumber.mockResolvedValue(user);
    h.users.findById.mockResolvedValue(user);
    withSignupRecords(h);
    h.preparedOtp.challengeId = challengeId;
    h.otp.issue.mockResolvedValue({
      ...h.preparedOtp,
      expiresAt: new Date(Date.now() + 300_000),
      expiresInSeconds: 300,
    });
    jest.spyOn(h.delivery, 'dispatch').mockResolvedValue(undefined);
    return { ...h, user };
  }

  it('issues a registration proof through the neutral login namespace without the abandoned password', async () => {
    const h = pendingHarness();
    await expect(h.svc.login({ phoneNumber }, ctx)).resolves.toEqual({
      challengeId,
      channel: 'whatsapp',
      maskedDestination: '+96••••567',
      codeLength: 6,
      expiresInSeconds: 300,
    });
    expect(h.otp.prepare).toHaveBeenCalledWith('LOGIN_OTP', {
      channel: 'whatsapp',
      destination: phoneNumber,
    });
    expect(h.otp.prepare.mock.invocationCallOrder[0]).toBeLessThan(
      h.users.findByPhoneNumber.mock.invocationCallOrder[0]!,
    );
    expect(h.otp.issue).toHaveBeenCalledWith(
      h.user.id,
      'REGISTRATION_OTP',
      h.fakeTx,
      { channel: 'whatsapp', destination: phoneNumber },
      h.preparedOtp,
    );
    expect(h.delivery.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ purpose: 'REGISTRATION_OTP', userId: h.user.id }),
      h.fakeTx,
    );
    expect(h.fakeTx.userLegalAcceptance.findMany).toHaveBeenCalledWith({
      where: {
        userId: h.user.id,
        source: 'SIGNUP',
        documentKind: { in: [...LEGAL_DOCUMENT_KINDS] },
      },
      select: { documentKind: true },
      distinct: ['documentKind'],
    });
    expect(h.passwords.verify).not.toHaveBeenCalled();
    expect(h.users.create).not.toHaveBeenCalled();
    expect(h.users.assignRole).not.toHaveBeenCalled();
    expect(h.fakeTx.user.update).not.toHaveBeenCalled();
    expect(h.fakeTx.user.updateMany).not.toHaveBeenCalled();
    expect(h.fakeTx.userLegalAcceptance.createMany).not.toHaveBeenCalled();
    expect(h.sessions.createForLogin).not.toHaveBeenCalled();
  });

  it.each([
    ['inactive', { isActive: false }],
    ['deleted', { deletedAt: new Date() }],
    ['suspended', { status: 'SUSPENDED' }],
    ['locked status', { status: 'LOCKED' }],
    ['email identity', { email: 'existing@example.test' }],
    ['verified email', { emailVerifiedAt: new Date() }],
    ['verified phone with pending status', { phoneVerifiedAt: new Date() }],
  ] as const)('does not recover a pending account with %s', async (_state, patch) => {
    const h = pendingHarness();
    h.users.findByPhoneNumber.mockResolvedValue({ ...h.user, ...patch });
    await expect(h.svc.login({ phoneNumber }, ctx)).resolves.toMatchObject({
      channel: 'whatsapp',
      codeLength: 6,
    });
    expect(h.otp.issue).not.toHaveBeenCalled();
    expect(h.delivery.enqueue).not.toHaveBeenCalled();
    expect(h.sessions.createForLogin).not.toHaveBeenCalled();
  });

  it.each([
    ['no roles', []],
    ['provider', [{ role: { name: 'provider', deletedAt: null } }]],
    ['admin', [{ role: { name: 'admin', deletedAt: null } }]],
    [
      'additional role',
      [
        { role: { name: 'customer', deletedAt: null } },
        { role: { name: 'admin', deletedAt: null } },
      ],
    ],
    ['archived customer role', [{ role: { name: 'customer', deletedAt: new Date() } }]],
  ])('keeps %s outside initial signup recovery', async (_state, roles) => {
    const h = pendingHarness();
    h.users.listRoles.mockResolvedValue(roles as never);
    await h.svc.login({ phoneNumber }, ctx);
    expect(h.otp.issue).not.toHaveBeenCalled();
    expect(h.delivery.enqueue).not.toHaveBeenCalled();
  });

  it.each([
    { label: 'missing', accepted: [] },
    { label: 'terms only', accepted: [{ documentKind: 'TERMS_OF_SERVICE' }] },
    { label: 'privacy only', accepted: [{ documentKind: 'PRIVACY_NOTICE' }] },
    {
      label: 'duplicate terms',
      accepted: [{ documentKind: 'TERMS_OF_SERVICE' }, { documentKind: 'TERMS_OF_SERVICE' }],
    },
  ])('requires original acceptance of both documents: $label', async ({ accepted }) => {
    const h = pendingHarness();
    h.fakeTx.userLegalAcceptance.findMany.mockResolvedValue(accepted);
    await h.svc.login({ phoneNumber }, ctx);
    expect(h.otp.issue).not.toHaveBeenCalled();
    expect(h.fakeTx.userLegalAcceptance.createMany).not.toHaveBeenCalled();
  });

  it.each(['verify', 'resend'] as const)(
    'rechecks role eligibility before %s can complete',
    async (action) => {
      const h = pendingHarness();
      h.users.listRoles.mockResolvedValue([{ role: { name: 'admin', deletedAt: null } }] as never);
      const proof = {
        userId: h.user.id,
        purpose: 'REGISTRATION_OTP' as const,
        channel: 'whatsapp' as const,
        destination: phoneNumber,
      };
      h.otp.verifyForLogin.mockResolvedValue({ consumed: proof });
      h.otp.resend.mockResolvedValue({
        ...proof,
        rawCode: '123456',
        expiresInSeconds: 300,
      });
      await expect(
        action === 'verify'
          ? h.svc.verifyOtp(challengeId, '123456', ctx)
          : h.svc.resendOtp(challengeId, ctx),
      ).rejects.toMatchObject({
        response: { code: 'AUTH_OTP_INVALID' },
      });
      expect(h.fakeTx.user.updateMany).not.toHaveBeenCalled();
      expect(h.sessions.createForLogin).not.toHaveBeenCalled();
      expect(h.delivery.enqueue).not.toHaveBeenCalled();
    },
  );
});

describe('passwordless WhatsApp login boundaries', () => {
  const phoneNumber = '+966501234567';
  const challengeId = `wa_login_${'a'.repeat(32)}`;
  const phoneUser = (overrides: Partial<User> = {}) =>
    makeUser({ phoneNumber, phoneVerifiedAt: new Date(), ...overrides });

  function phoneHarness() {
    const h = makeHarness();
    h.channels.getChannel.mockResolvedValue('whatsapp');
    h.users.findByPhoneNumber.mockResolvedValue(phoneUser());
    h.preparedOtp.challengeId = challengeId;
    h.otp.issue.mockResolvedValue({
      ...h.preparedOtp,
      expiresAt: new Date(Date.now() + 300_000),
      expiresInSeconds: 300,
    });
    jest.spyOn(h.delivery, 'dispatch').mockResolvedValue(undefined);
    return h;
  }

  it.each([
    ['unknown', null],
    ['unverified', { phoneVerifiedAt: null }],
    ['deleted', { deletedAt: new Date() }],
    ['inactive', { isActive: false }],
    ['suspended', { status: 'SUSPENDED' }],
    ['locked status', { status: 'LOCKED' }],
    ['pending signup', { status: 'PENDING_VERIFICATION' }],
  ] as const)('returns the same opaque phone challenge for %s accounts', async (_state, patch) => {
    const h = phoneHarness();
    h.users.findByPhoneNumber.mockResolvedValue(patch === null ? null : phoneUser(patch));

    const result = await h.svc.login({ phoneNumber }, ctx);

    expect(result).toEqual({
      challengeId: expect.stringMatching(/^wa_login_[A-Za-z0-9_-]{32}$/u),
      channel: 'whatsapp',
      maskedDestination: '+96••••567',
      codeLength: 6,
      expiresInSeconds: 300,
    });
    expect(h.otp.prepare).toHaveBeenCalledTimes(1);
    expect(h.otp.prepare.mock.invocationCallOrder[0]).toBeLessThan(
      h.users.findByPhoneNumber.mock.invocationCallOrder[0]!,
    );
    expect(h.passwords.verify).not.toHaveBeenCalled();
    expect(h.otp.issue).not.toHaveBeenCalled();
    expect(h.delivery.enqueue).not.toHaveBeenCalled();
    expect(h.attempts.recordSuccess).not.toHaveBeenCalled();
    expect(h.attempts.recordFailure).not.toHaveBeenCalled();
    expect(h.sessions.createForLogin).not.toHaveBeenCalled();
    expect(h.users.create).not.toHaveBeenCalled();
  });

  it('keeps a temporary account lock and does not let a phone submission clear it', async () => {
    const h = phoneHarness();
    h.attempts.isLocked.mockReturnValue(true);
    await expect(h.svc.login({ phoneNumber }, ctx)).resolves.toMatchObject({
      channel: 'whatsapp',
      codeLength: 6,
    });
    expect(h.otp.issue).not.toHaveBeenCalled();
    expect(h.attempts.recordSuccess).not.toHaveBeenCalled();
  });

  it('does not issue against a new owner if phone ownership changes while acquiring its lock', async () => {
    const h = phoneHarness();
    h.users.findByPhoneNumber
      .mockResolvedValueOnce(phoneUser())
      .mockResolvedValueOnce(phoneUser({ id: 'u-other' }));
    await expect(h.svc.login({ phoneNumber }, ctx)).resolves.toMatchObject({
      channel: 'whatsapp',
      codeLength: 6,
    });
    expect(h.otp.issue).not.toHaveBeenCalled();
    expect(h.fakeTx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('rechecks the selected channel inside the transaction before looking up the phone', async () => {
    const h = phoneHarness();
    h.channels.getChannel.mockResolvedValueOnce('whatsapp').mockResolvedValueOnce('email');
    await expect(h.svc.login({ phoneNumber }, ctx)).rejects.toMatchObject({
      response: { code: 'AUTH_CHANNEL_CHANGED' },
    });
    expect(h.users.findByPhoneNumber).not.toHaveBeenCalled();
    expect(h.otp.issue).not.toHaveBeenCalled();
  });

  it('rolls a suppressed issuance out of the transaction and returns a neutral envelope', async () => {
    const h = phoneHarness();
    let committed = false;
    jest.spyOn(h.tx, 'run').mockImplementation(async (fn) => {
      const result = await fn(h.fakeTx as never);
      committed = true;
      return result;
    });
    jest.spyOn(h.delivery, 'enqueue').mockResolvedValue({ deliveryId: null, intent: null });

    const response = await h.svc.login({ phoneNumber }, ctx);

    expect(response.challengeId).toMatch(/^wa_login_[A-Za-z0-9_-]{32}$/u);
    expect(response.challengeId).not.toBe(challengeId);
    expect(committed).toBe(false);
    expect(h.otp.issue).toHaveBeenCalledTimes(1);
    expect(h.delivery.dispatch).not.toHaveBeenCalled();
    expect(h.attempts.recordSuccess).not.toHaveBeenCalled();
  });

  it('returns after commit without waiting for provider delivery or checking a legacy password', async () => {
    const h = phoneHarness();
    jest.spyOn(h.delivery, 'dispatch').mockReturnValue(new Promise(() => undefined));
    await expect(h.svc.login({ phoneNumber, password: 'not-a-proof' }, ctx)).resolves.toMatchObject(
      { challengeId, channel: 'whatsapp' },
    );
    expect(h.passwords.verify).not.toHaveBeenCalled();
    expect(h.sessions.createForLogin).not.toHaveBeenCalled();
  });

  it('resets failed login counters only after consuming the phone OTP, even after a channel switch', async () => {
    const h = phoneHarness();
    await h.svc.login({ phoneNumber }, ctx);
    expect(h.attempts.recordSuccess).not.toHaveBeenCalled();
    h.channels.getChannel.mockResolvedValue('email');
    h.channels.getChannel.mockClear();
    h.otp.verifyForLogin.mockResolvedValue({
      consumed: {
        userId: 'u-1',
        purpose: 'LOGIN_OTP',
        channel: 'whatsapp',
        destination: phoneNumber,
      },
    });
    h.users.findById.mockResolvedValue(phoneUser());
    h.sessions.createForLogin.mockResolvedValue({ session: { id: 'phone-session' } } as never);

    await h.svc.verifyOtp(challengeId, '123456', ctx);

    expect(h.attempts.recordSuccess).toHaveBeenCalledWith('u-1', h.fakeTx);
    expect(h.otp.verifyForLogin.mock.invocationCallOrder[0]).toBeLessThan(
      h.attempts.recordSuccess.mock.invocationCallOrder[0]!,
    );
    expect(h.sessions.createForLogin).toHaveBeenCalledTimes(1);
    expect(h.channels.getChannel).not.toHaveBeenCalled();
  });

  it('keeps email login password-required when email is selected', async () => {
    const h = makeHarness();
    await expect(h.svc.login({ email: 'ada@example.com' }, ctx)).rejects.toMatchObject({
      response: { code: 'VALIDATION_ERROR' },
    });
    expect(h.users.findByEmail).not.toHaveBeenCalled();
    expect(h.otp.issue).not.toHaveBeenCalled();
  });
});

describe('anonymous OTP preparation work', () => {
  const phoneNumber = '+966501234567';
  const registration = {
    email: 'ada@example.com',
    password: 'a-reasonable-passphrase',
    firstName: 'Ada',
    lastName: 'Lovelace',
    legalAcceptance,
  };
  const verifiedPhoneUser = () =>
    makeUser({ email: null, emailVerifiedAt: null, phoneNumber, phoneVerifiedAt: new Date() });

  it.each(['new', 'duplicate', 'uniqueness race', 'suppressed'] as const)(
    'does exactly one OTP preparation before registration lookup for the %s path',
    async (outcome) => {
      const h = makeHarness();
      h.users.findByEmail.mockResolvedValue(outcome === 'duplicate' ? makeUser() : null);
      h.users.create.mockResolvedValue(
        makeUser({ status: 'PENDING_VERIFICATION', emailVerifiedAt: null }),
      );
      if (outcome === 'uniqueness race') {
        h.users.create.mockRejectedValue({ code: 'P2002', meta: { target: ['email'] } });
      }
      if (outcome === 'suppressed') {
        jest.spyOn(h.delivery, 'enqueue').mockResolvedValue({ deliveryId: null, intent: null });
      }

      const response = await h.svc.register(registration, ctx);

      expect(h.otp.prepare).toHaveBeenCalledTimes(1);
      expect(h.otp.prepare.mock.invocationCallOrder[0]).toBeLessThan(
        jest.mocked(h.tx.run).mock.invocationCallOrder[0]!,
      );
      expect(h.otp.prepare.mock.invocationCallOrder[0]).toBeLessThan(
        h.users.findByEmail.mock.invocationCallOrder[0]!,
      );
      if (outcome === 'new' || outcome === 'suppressed') {
        expect(h.otp.issue).toHaveBeenCalledTimes(1);
        expect(h.otp.issue.mock.calls[0]![4]).toBe(h.preparedOtp);
      } else {
        expect(h.otp.issue).not.toHaveBeenCalled();
        expect(h.delivery.enqueue).not.toHaveBeenCalled();
      }
      if (outcome !== 'new') expect(h.delivery.dispatch).not.toHaveBeenCalled();
      expect(response).toMatchObject({ channel: 'email', codeLength: 6 });
      expect(response).not.toHaveProperty('tokenHash');
      expect(response).not.toHaveProperty('rawCode');
      expect(h.sessions.createForLogin).not.toHaveBeenCalled();
    },
  );

  it.each(['known', 'unknown', 'unverified', 'inactive', 'suppressed'] as const)(
    'does exactly one OTP preparation before recovery lookup for the %s path',
    async (outcome) => {
      const h = makeHarness();
      h.users.findByPhoneNumber.mockResolvedValue(
        outcome === 'unknown'
          ? null
          : {
              ...verifiedPhoneUser(),
              ...(outcome === 'unverified' ? { phoneVerifiedAt: null } : {}),
              ...(outcome === 'inactive' ? { isActive: false } : {}),
            },
      );
      jest.spyOn(h.delivery, 'dispatch').mockResolvedValue(undefined);
      if (outcome === 'suppressed') {
        jest.spyOn(h.delivery, 'enqueue').mockResolvedValue({ deliveryId: null, intent: null });
      }

      const response = await h.svc.forgotPasswordOtp(phoneNumber, ctx);

      expect(h.otp.prepare).toHaveBeenCalledTimes(1);
      expect(h.otp.prepare.mock.invocationCallOrder[0]).toBeLessThan(
        jest.mocked(h.tx.run).mock.invocationCallOrder[0]!,
      );
      expect(h.otp.prepare.mock.invocationCallOrder[0]).toBeLessThan(
        h.users.findByPhoneNumber.mock.invocationCallOrder[0]!,
      );
      if (outcome === 'known' || outcome === 'suppressed') {
        expect(h.otp.issue).toHaveBeenCalledTimes(1);
        expect(h.otp.issue.mock.calls[0]![4]).toBe(h.preparedOtp);
      } else {
        expect(h.otp.issue).not.toHaveBeenCalled();
        expect(h.delivery.enqueue).not.toHaveBeenCalled();
      }
      if (outcome !== 'known') expect(h.delivery.dispatch).not.toHaveBeenCalled();
      expect(response).toMatchObject({ channel: 'whatsapp', codeLength: 6 });
      expect(response).not.toHaveProperty('tokenHash');
      expect(response).not.toHaveProperty('rawCode');
      expect(h.sessions.createForLogin).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['registration', 'new'],
    ['registration', 'duplicate'],
    ['recovery', 'known'],
    ['recovery', 'unknown'],
  ] as const)(
    'awaits OTP preparation on %s %s before opening a transaction',
    async (flow, outcome) => {
      const h = makeHarness();
      h.users.findByEmail.mockResolvedValue(outcome === 'duplicate' ? makeUser() : null);
      h.users.create.mockResolvedValue(makeUser());
      h.users.findByPhoneNumber.mockResolvedValue(outcome === 'known' ? verifiedPhoneUser() : null);
      jest.spyOn(h.delivery, 'dispatch').mockResolvedValue(undefined);
      let release!: () => void;
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      let began!: () => void;
      const preparationStarted = new Promise<void>((resolve) => {
        began = resolve;
      });
      h.otp.prepare.mockImplementation(async () => {
        began();
        await pending;
        return h.preparedOtp;
      });
      let completed = false;
      const response = (
        flow === 'registration'
          ? h.svc.register(registration, ctx)
          : h.svc.forgotPasswordOtp(phoneNumber, ctx)
      ).then((result) => {
        completed = true;
        return result;
      });
      try {
        await preparationStarted;
        expect(completed).toBe(false);
        expect(h.tx.run).not.toHaveBeenCalled();
        expect(h.users.findByEmail).not.toHaveBeenCalled();
        expect(h.users.findByPhoneNumber).not.toHaveBeenCalled();
        expect(h.otp.issue).not.toHaveBeenCalled();
        expect(h.delivery.enqueue).not.toHaveBeenCalled();
      } finally {
        release();
        await response;
      }
      expect(completed).toBe(true);
      expect(h.otp.prepare).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['new', 'duplicate'] as const)(
    'skips OTP work uniformly when development registration verification is disabled: %s',
    async (outcome) => {
      const h = makeHarness(false);
      h.users.findByEmail.mockResolvedValue(outcome === 'duplicate' ? makeUser() : null);
      h.users.create.mockResolvedValue(makeUser());
      await h.svc.register(registration, ctx);
      expect(h.otp.prepare).not.toHaveBeenCalled();
      expect(h.otp.issue).not.toHaveBeenCalled();
      expect(h.delivery.enqueue).not.toHaveBeenCalled();
    },
  );
});

describe('anonymous authentication delivery timing', () => {
  async function withPendingDelivery(
    run: (h: ReturnType<typeof makeHarness>) => Promise<unknown>,
  ): Promise<void> {
    const h = makeHarness();
    let release!: () => void;
    let completed = false;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    jest.spyOn(h.delivery, 'dispatch').mockImplementation(async () => {
      await pending;
      completed = true;
    });
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        run(h),
        new Promise<never>((_resolve, reject) => {
          timeout = setTimeout(
            () => reject(new Error('Anonymous response waited for delivery')),
            1000,
          );
        }),
      ]);
      expect(h.delivery.dispatch).toHaveBeenCalledTimes(1);
      expect(completed).toBe(false);
    } finally {
      if (timeout) clearTimeout(timeout);
      release();
      await pending;
    }
  }

  it('returns registration while its committed delivery remains pending', async () => {
    await withPendingDelivery(async (h) => {
      h.users.findByEmail.mockResolvedValue(null);
      h.users.create.mockResolvedValue(
        makeUser({ status: 'PENDING_VERIFICATION', emailVerifiedAt: null }),
      );
      await expect(
        h.svc.register(
          {
            email: 'ada@example.com',
            password: 'a-reasonable-passphrase',
            firstName: 'Ada',
            lastName: 'Lovelace',
            legalAcceptance,
          },
          ctx,
        ),
      ).resolves.toHaveProperty('challengeId');
    });
  });

  it('returns phone recovery while its committed delivery remains pending', async () => {
    await withPendingDelivery(async (h) => {
      const phoneNumber = '+966501234567';
      h.users.findByPhoneNumber.mockResolvedValue(
        makeUser({
          email: null,
          emailVerifiedAt: null,
          phoneNumber,
          phoneVerifiedAt: new Date(),
        }),
      );
      await expect(h.svc.forgotPasswordOtp(phoneNumber, ctx)).resolves.toHaveProperty(
        'challengeId',
      );
    });
  });
});

describe('email contact enrollment for phone-only accounts', () => {
  const email = 'linked@example.com';
  const user = () =>
    makeUser({
      email: null,
      emailVerifiedAt: null,
      phoneNumber: '+966501234567',
      phoneVerifiedAt: new Date(),
    });

  it('requires the current password and leaves the pending email outside the account', async () => {
    const h = makeHarness();
    h.users.findById.mockResolvedValue(user());
    h.users.findByEmail.mockResolvedValue(null);
    h.passwords.verify.mockResolvedValue(false);
    await expect(h.svc.requestEmailEnrollment('u-1', email, 'wrong', ctx)).rejects.toThrow();
    expect(h.otp.issue).not.toHaveBeenCalled();
    h.passwords.verify.mockResolvedValue(true);
    await h.svc.requestEmailEnrollment('u-1', ' Linked@Example.com ', 'current', ctx);
    expect(h.otp.issue).toHaveBeenCalledWith('u-1', 'EMAIL_CONTACT_OTP', h.fakeTx, {
      channel: 'email',
      destination: email,
    });
    expect(h.fakeTx.user.update).not.toHaveBeenCalled();
  });

  it('does not send a linking code for another account’s email', async () => {
    const h = makeHarness();
    h.users.findById.mockResolvedValue(user());
    h.users.findByEmail.mockResolvedValue(makeUser({ id: 'other', email }));
    h.passwords.verify.mockResolvedValue(true);
    const result = await h.svc.requestEmailEnrollment('u-1', email, 'current', ctx);
    expect(result.channel).toBe('email');
    expect(h.otp.issue).not.toHaveBeenCalled();
    expect(h.delivery.enqueue).not.toHaveBeenCalled();
  });

  it('attaches only its owner’s verified email and invalidates previous contact challenges', async () => {
    const h = makeHarness();
    h.users.findById.mockResolvedValue(user());
    h.otp.verifyForEmailEnrollment.mockResolvedValue({
      consumed: {
        userId: 'u-1',
        purpose: 'EMAIL_CONTACT_OTP',
        channel: 'email',
        destination: email,
      },
    });
    await h.svc.verifyEmailEnrollment('u-1', 'challenge', '123456', ctx);
    expect(h.fakeTx.user.update).toHaveBeenCalledWith({
      where: { id: 'u-1' },
      data: { email, emailVerifiedAt: expect.any(Date) },
    });
    expect(h.verification.revokeOutstandingForUser).toHaveBeenCalledWith('u-1', h.fakeTx);
    expect(h.sessions.createForLogin).not.toHaveBeenCalled();
  });

  it('refuses another account’s email code and rolls back a raced unique email claim', async () => {
    const h = makeHarness();
    h.users.findById.mockResolvedValue(user());
    h.otp.verifyForEmailEnrollment.mockResolvedValue({
      consumed: {
        userId: 'other',
        purpose: 'EMAIL_CONTACT_OTP',
        channel: 'email',
        destination: email,
      },
    });
    await expect(
      h.svc.verifyEmailEnrollment('u-1', 'challenge', '123456', ctx),
    ).rejects.toMatchObject({ response: { code: 'AUTH_OTP_INVALID' } });
    expect(h.fakeTx.user.update).not.toHaveBeenCalled();
    h.otp.verifyForEmailEnrollment.mockResolvedValue({
      consumed: {
        userId: 'u-1',
        purpose: 'EMAIL_CONTACT_OTP',
        channel: 'email',
        destination: email,
      },
    });
    h.fakeTx.user.update.mockRejectedValue({ code: 'P2002', meta: { target: ['email'] } });
    await expect(
      h.svc.verifyEmailEnrollment('u-1', 'challenge', '123456', ctx),
    ).rejects.toMatchObject({ response: { code: 'AUTH_OTP_INVALID' } });
  });
});

describe('email contact reassignment fences anonymous token issuance', () => {
  const ctx: import('./authentication.service').ClientContext = {
    device: { ipAddress: '127.0.0.1', userAgent: 'contact-race-test', clientKind: 'WEB' },
    requestId: 'contact-race-test',
  };

  it.each(['forgotPassword', 'resendVerification'] as const)(
    '%s never sends a new token to an address removed while waiting for the account lock',
    async (method) => {
      const h = makeHarness();
      h.users.findByEmail
        .mockResolvedValueOnce(makeUser({ emailVerifiedAt: null }))
        .mockResolvedValueOnce(null);
      await expect(h.svc[method]('ada@example.com', ctx)).resolves.toBeUndefined();
      expect(h.verification.issue).not.toHaveBeenCalled();
      expect(h.mail.send).not.toHaveBeenCalled();
    },
  );

  it.each(['forgotPassword', 'resendVerification'] as const)(
    '%s does not redirect a locked request to a different owner of the same address',
    async (method) => {
      const h = makeHarness();
      h.users.findByEmail
        .mockResolvedValueOnce(makeUser({ emailVerifiedAt: null }))
        .mockResolvedValueOnce(makeUser({ id: 'other-account', emailVerifiedAt: null }));
      await expect(h.svc[method]('ada@example.com', ctx)).resolves.toBeUndefined();
      expect(h.verification.issue).not.toHaveBeenCalled();
      expect(h.mail.send).not.toHaveBeenCalled();
    },
  );
});
