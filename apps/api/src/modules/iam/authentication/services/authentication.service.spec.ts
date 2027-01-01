import type { Role, User } from '@homeservicemarketplace/database';

import { AuthChannelService } from '../../../../infrastructure/auth-channel/auth-channel.service';
import { OtpDeliveryService } from '../../../../infrastructure/auth-channel/otp-delivery.service';
import type { AppConfigService } from '../../../../config/app-config.service';
import { MailPort } from '../../../../infrastructure/mail/mail.port';
import type { RoleRepository } from '../../../../infrastructure/persistence/iam/role.repository';
import type { UserRepository } from '../../../../infrastructure/persistence/iam/user.repository';
import type { TransactionRunner } from '../../../../infrastructure/prisma/transaction.runner';
import type { SecurityEventsBus } from '../../../../shared/security-events/security-events.bus';
import type { AuditService } from '../../audit/audit.service';
import { CURRENT_LEGAL_DOCUMENTS, STAFF_GRANTS } from '@homeservicemarketplace/contracts';
import { LegalAcceptanceService } from '../../legal/legal-acceptance.service';
import { AuthenticationService } from './authentication.service';
import type { LoginAttemptService } from './login-attempt.service';
import type { SessionService } from './session.service';

afterEach(() => jest.restoreAllMocks());

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 'u-1',
    publicCode: 'U274M9K2X',
    email: 'ada@example.com',
    phoneNumber: null,
    phoneVerifiedAt: null,
    firstName: 'Ada',
    lastName: 'Lovelace',
    isActive: true,
    status: 'ACTIVE',
    emailVerifiedAt: new Date(),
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
  staffAccount: { findUnique: jest.Mock; updateMany: jest.Mock };
  auditEvent: { create: jest.Mock };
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

function makeHarness() {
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
    invalidateForUser: jest.fn(),
    invalidateEnrollment: jest.fn(),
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
    staffAccount: { findUnique: jest.fn().mockResolvedValue(null), updateMany: jest.fn() },
    auditEvent: { create: jest.fn() },
    outboxEvent: { createMany: jest.fn() },
    $queryRaw: jest.fn().mockResolvedValue([{ ok: 1 }]),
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

  // Disable the timing floor only in these tests.
  const config: AppConfigService = {
    get: (k: string) => {
      if (k === 'AUTH_ANTI_ENUM_DELAY_MS') return 0;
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
    otp,
    sessions,
    attempts,
    tx,
    audit,
    config,
    securityEvents,
    new LegalAcceptanceService(config),
    channels,
    delivery,
  );

  return {
    svc,
    users,
    roles,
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

const ctx = {
  device: { ipAddress: '1.1.1.1', userAgent: 'ua', clientKind: 'WEB' as const },
  requestId: 'req-1',
};

const email = 'ada@example.com';
const phoneNumber = '+963944123456';
const profile = { firstName: 'Ada', lastName: 'Lovelace', legalAcceptance };
const emailContact = { channel: 'email' as const, destination: email };
const phoneContact = { channel: 'whatsapp' as const, destination: phoneNumber };
function pending(overrides: Partial<User> = {}) {
  return makeUser({
    firstName: '',
    lastName: '',
    emailVerifiedAt: null,
    status: 'PENDING_VERIFICATION',
    ...overrides,
  });
}

describe('OTP sign-in', () => {
  it.each([
    { input: { email: 'Ada@Example.COM' }, contact: emailContact, account: makeUser() },
    {
      input: { phoneNumber },
      contact: phoneContact,
      account: makeUser({
        email: null,
        emailVerifiedAt: null,
        phoneNumber,
        phoneVerifiedAt: new Date(),
      }),
    },
  ])(
    'delivers only to the exact verified account and creates no session on challenge',
    async ({ input, contact, account }) => {
      const h = makeHarness();
      h.users.findByEmail.mockResolvedValue(account);
      h.users.findByPhoneNumber.mockResolvedValue(account);
      const envelope = await h.svc.login(input, ctx);
      expect(h.otp.prepare).toHaveBeenCalledWith('LOGIN_OTP', contact);
      expect(h.otp.issue).toHaveBeenCalledWith(
        account.id,
        'LOGIN_OTP',
        h.fakeTx,
        contact,
        h.preparedOtp,
        {},
      );
      expect(h.delivery.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({ ...contact, purpose: 'LOGIN_OTP' }),
        h.fakeTx,
      );
      expect(h.delivery.dispatch).toHaveBeenCalledTimes(1);
      expect(envelope).toMatchObject({
        channel: contact.channel,
        codeLength: 6,
        expiresInSeconds: 300,
      });
      for (const sensitive of [
        account.id,
        h.preparedOtp.rawCode,
        h.preparedOtp.tokenHash,
        contact.destination,
      ])
        expect(JSON.stringify(envelope)).not.toContain(sensitive);
      expect(h.sessions.createForLogin).not.toHaveBeenCalled();
      expect(h.attempts.recordSuccess).not.toHaveBeenCalled();
    },
  );

  it('dispatches only after pending commitment and does not wait on provider latency', async () => {
    const h = makeHarness();
    h.users.findByEmail.mockResolvedValue(makeUser());
    let committed = false;
    jest.spyOn(h.tx, 'run').mockImplementation(async (fn) => {
      const result = await fn(h.fakeTx as never);
      committed = true;
      return result;
    });
    jest.spyOn(h.delivery, 'dispatch').mockImplementation(() => {
      expect(committed).toBe(true);
      return new Promise<void>(() => undefined);
    });
    await expect(h.svc.login({ email }, ctx)).resolves.toMatchObject({ challengeId: 'chal-fake' });
  });

  it('fails before account lookup if the requested WhatsApp transport is unavailable', async () => {
    const h = makeHarness();
    h.channels.assertWhatsAppReady.mockImplementation(() => {
      throw new Error('unavailable');
    });
    await expect(h.svc.login({ phoneNumber }, ctx)).rejects.toThrow('unavailable');
    expect(h.users.findByPhoneNumber).not.toHaveBeenCalled();
  });

  it.each([
    makeUser({ deletedAt: new Date() }),
    makeUser({ isActive: false }),
    makeUser({ status: 'SUSPENDED' }),
    makeUser({ status: 'LOCKED' }),
    makeUser({ mfaEnabled: true }),
    makeUser({ emailVerifiedAt: null }),
    pending({ firstName: 'Already assigned' }),
    pending({ phoneNumber }),
    pending({ phoneVerifiedAt: new Date() }),
  ])('keeps ineligible identities neutral even for correct-shaped requests', async (account) => {
    const h = makeHarness();
    h.users.findByEmail.mockResolvedValue(account);
    const reply = await h.svc.login({ email }, ctx);
    expect(reply).toMatchObject({ channel: 'email', codeLength: 6, expiresInSeconds: 300 });
    expect(reply.challengeId).toMatch(/^[a-zA-Z0-9_-]{32}$/);
    expect(h.otp.prepare).toHaveBeenCalledTimes(1);
    expect(h.otp.issue).not.toHaveBeenCalled();
    expect(h.delivery.enqueue).not.toHaveBeenCalled();
  });

  it('does not follow a contact that moved to another user while waiting on the row lock', async () => {
    const h = makeHarness();
    h.users.findByEmail
      .mockResolvedValueOnce(makeUser())
      .mockResolvedValueOnce(makeUser({ id: 'another' }));
    await h.svc.login({ email }, ctx);
    expect(h.fakeTx.$queryRaw).toHaveBeenCalled();
    expect(h.otp.issue).not.toHaveBeenCalled();
  });

  it('keeps a temporary lock until valid possession, never clearing it on submission', async () => {
    const h = makeHarness();
    h.attempts.isLocked.mockReturnValue(true);
    h.users.findByEmail.mockResolvedValue(makeUser());
    await h.svc.login({ email }, ctx);
    expect(h.otp.issue).not.toHaveBeenCalled();
    expect(h.attempts.recordSuccess).not.toHaveBeenCalled();
  });

  it('uses the OTP login flow for an existing account submitted through register, preserving all profile fields', async () => {
    const h = makeHarness();
    h.users.findByEmail.mockResolvedValue(makeUser());
    await h.svc.register({ email, ...profile, firstName: 'Changed' }, ctx);
    expect(h.otp.issue).toHaveBeenCalledWith(
      'u-1',
      'LOGIN_OTP',
      h.fakeTx,
      emailContact,
      h.preparedOtp,
      {},
    );
    expect(h.users.create).not.toHaveBeenCalled();
    expect(h.users.assignRole).not.toHaveBeenCalled();
    expect(h.fakeTx.userLegalAcceptance.createMany).not.toHaveBeenCalled();
  });

  it('rejects stale signup acceptance before revealing whether the contact exists', async () => {
    const h = makeHarness();
    await expect(
      h.svc.register(
        { email, ...profile, legalAcceptance: { ...legalAcceptance, termsVersion: 'old' } },
        ctx,
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(h.users.findByEmail).not.toHaveBeenCalled();
    expect(h.otp.issue).not.toHaveBeenCalled();
  });

  it('defers names, legal acceptance and role assignment until the same registration proof is consumed', async () => {
    const h = makeHarness();
    h.users.findByEmail.mockResolvedValue(null);
    h.users.create.mockResolvedValue(pending());
    await h.svc.register({ email, ...profile, firstName: '  Ada ' }, ctx);
    expect(h.users.create).toHaveBeenCalledWith(
      { email, phoneNumber: null, firstName: '', lastName: '' },
      h.fakeTx,
    );
    expect(h.otp.issue).toHaveBeenCalledWith(
      'u-1',
      'REGISTRATION_OTP',
      h.fakeTx,
      emailContact,
      h.preparedOtp,
      { signupData: profile },
    );
    expect(h.fakeTx.userLegalAcceptance.createMany).not.toHaveBeenCalled();
    expect(h.users.assignRole).not.toHaveBeenCalled();
    expect(h.fakeTx.outboxEvent.createMany).not.toHaveBeenCalled();
  });

  it.each([
    { code: 'P2002', meta: { target: ['email'] } },
    { code: '23505', constraint: 'User_email_key' },
  ])('concurrent unique contact conflicts are neutral and grant nothing', async (error) => {
    const h = makeHarness();
    h.users.findByEmail.mockResolvedValue(null);
    h.users.create.mockRejectedValueOnce(error);
    await expect(h.svc.login({ email }, ctx)).resolves.toMatchObject({
      codeLength: 6,
      channel: 'email',
    });
    expect(h.users.create).toHaveBeenCalledTimes(1);
    expect(h.delivery.dispatch).not.toHaveBeenCalled();
  });

  it.each([
    { code: 'P2002', meta: { target: ['publicCode'] } },
    { code: '23505', constraint: 'User_publicCode_key' },
  ])(
    'retries a generated code collision around the entire transaction and delivers once',
    async (error) => {
      const h = makeHarness();
      h.users.findByEmail.mockResolvedValue(null);
      h.users.create.mockRejectedValueOnce(error).mockResolvedValueOnce(pending());
      await h.svc.login({ email }, ctx);
      expect(h.tx.run).toHaveBeenCalledTimes(2);
      expect(h.delivery.dispatch).toHaveBeenCalledTimes(1);
    },
  );

  it('propagates unrelated constraint failures', async () => {
    const h = makeHarness();
    h.users.findByEmail.mockResolvedValue(null);
    const error = { code: 'P2002', meta: { target: ['unrelated'] } };
    h.users.create.mockRejectedValueOnce(error);
    await expect(h.svc.login({ email }, ctx)).rejects.toBe(error);
  });

  it('a suppressed ticket forces transaction rollback and preserves the neutral response', async () => {
    const h = makeHarness();
    h.users.findByEmail.mockResolvedValue(makeUser());
    jest.spyOn(h.delivery, 'enqueue').mockResolvedValueOnce({ deliveryId: null, intent: null });
    let committed = false;
    jest.spyOn(h.tx, 'run').mockImplementation(async (fn) => {
      const value = await fn(h.fakeTx as never);
      committed = true;
      return value;
    });
    await expect(h.svc.login({ email }, ctx)).resolves.toMatchObject({ codeLength: 6 });
    expect(committed).toBe(false);
    expect(h.delivery.dispatch).not.toHaveBeenCalled();
  });

  it('new identifiers get a real challenge; only valid possession allows the signup prompt', async () => {
    const h = makeHarness();
    h.users.findByEmail.mockResolvedValue(null);
    h.users.create.mockResolvedValue(pending());
    await h.svc.login({ email }, ctx);
    expect(h.otp.issue).toHaveBeenCalledWith(
      'u-1',
      'REGISTRATION_OTP',
      h.fakeTx,
      emailContact,
      h.preparedOtp,
      {},
    );
    h.otp.verifyForLogin.mockResolvedValue({
      consumed: { userId: 'u-1', purpose: 'REGISTRATION_OTP', ...emailContact },
    });
    h.users.findById.mockResolvedValue(pending());
    await expect(h.svc.verifyOtp('challenge', '123456', ctx)).rejects.toMatchObject({
      response: { code: 'AUTH_SIGNUP_REQUIRED' },
    });
    expect(h.users.assignRole).not.toHaveBeenCalled();
    expect(h.sessions.createForLogin).not.toHaveBeenCalled();
  });

  it.each(['email', 'whatsapp'] as const)(
    'activates only a verified %s signup and records exact accepted documents atomically',
    async (channel) => {
      const h = makeHarness();
      const contact = channel === 'email' ? emailContact : phoneContact;
      const account = channel === 'email' ? pending() : pending({ phoneNumber, email: null });
      const active = makeUser({
        ...account,
        firstName: profile.firstName,
        lastName: profile.lastName,
        status: 'ACTIVE',
        ...(channel === 'email'
          ? { emailVerifiedAt: new Date() }
          : { phoneVerifiedAt: new Date() }),
      });
      h.users.findById.mockResolvedValueOnce(account).mockResolvedValue(active);
      h.otp.verifyForLogin.mockResolvedValue({
        consumed: {
          userId: 'u-1',
          purpose: 'REGISTRATION_OTP',
          ...contact,
          ...(channel === 'email' ? { signupData: profile } : {}),
        },
      });
      await h.svc.verifyOtp('challenge', '123456', ctx, channel === 'email' ? undefined : profile);
      const data = h.fakeTx.user.updateMany.mock.calls[0][0].data;
      expect(data).toEqual({
        status: 'ACTIVE',
        firstName: 'Ada',
        lastName: 'Lovelace',
        [channel === 'email' ? 'emailVerifiedAt' : 'phoneVerifiedAt']: expect.any(Date),
      });
      expect(h.users.assignRole).toHaveBeenCalledWith('u-1', 'role-customer', h.fakeTx);
      expect(h.fakeTx.userLegalAcceptance.createMany.mock.calls[0][0].data).toEqual([
        expect.objectContaining({
          userId: 'u-1',
          documentKind: 'TERMS_OF_SERVICE',
          version: legalAcceptance.termsVersion,
          source: 'SIGNUP',
        }),
        expect.objectContaining({
          userId: 'u-1',
          documentKind: 'PRIVACY_NOTICE',
          version: legalAcceptance.privacyVersion,
          source: 'SIGNUP',
        }),
      ]);
      expect(h.sessions.createForLogin).toHaveBeenCalledWith(expect.anything(), h.fakeTx);
      expect(h.fakeTx.outboxEvent.createMany).toHaveBeenCalledTimes(1);
      expect(h.audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'LOGIN_SUCCESS' }),
        h.fakeTx,
      );
    },
  );

  it('suspension racing activation cannot be overwritten', async () => {
    const h = makeHarness();
    h.otp.verifyForLogin.mockResolvedValue({
      consumed: {
        userId: 'u-1',
        purpose: 'REGISTRATION_OTP',
        ...emailContact,
        signupData: profile,
      },
    });
    h.users.findById.mockResolvedValue(pending());
    h.fakeTx.user.updateMany.mockResolvedValue({ count: 0 });
    await expect(h.svc.verifyOtp('challenge', '123456', ctx)).rejects.toMatchObject({
      response: { code: 'AUTH_OTP_INVALID' },
    });
    expect(h.sessions.createForLogin).not.toHaveBeenCalled();
    expect(h.users.assignRole).not.toHaveBeenCalled();
  });

  it('blocks privileged pending accounts from public signup', async () => {
    const h = makeHarness();
    h.users.findById.mockResolvedValue(pending());
    h.users.listRoles.mockResolvedValue([{ role: { name: 'admin' } }] as never);
    h.otp.verifyForLogin.mockResolvedValue({
      consumed: {
        userId: 'u-1',
        purpose: 'REGISTRATION_OTP',
        ...emailContact,
        signupData: profile,
      },
    });
    await expect(h.svc.verifyOtp('challenge', '123456', ctx)).rejects.toMatchObject({
      response: { code: 'AUTH_OTP_INVALID' },
    });
    expect(h.sessions.createForLogin).not.toHaveBeenCalled();
  });

  it('permits a provisioned dedicated team mailbox only after proof and marks it verified on success', async () => {
    const h = makeHarness();
    const assigned = makeUser({ emailVerifiedAt: null });
    h.users.findByEmail.mockResolvedValue(assigned);
    h.users.listRoles.mockResolvedValue([{ role: { name: 'technical' } }] as never);
    await h.svc.login({ email }, ctx);
    expect(h.otp.issue).toHaveBeenCalledWith(
      'u-1',
      'LOGIN_OTP',
      h.fakeTx,
      emailContact,
      h.preparedOtp,
      {},
    );
    expect(h.fakeTx.user.update).not.toHaveBeenCalled();
    h.users.findById.mockResolvedValueOnce(assigned).mockResolvedValueOnce(makeUser());
    h.otp.verifyForLogin.mockResolvedValue({
      consumed: { userId: 'u-1', purpose: 'LOGIN_OTP', ...emailContact },
    });
    const result = await h.svc.verifyOtp('challenge', '123456', ctx);
    expect(result.roles).toEqual(['technical']);
    expect(h.fakeTx.user.update).toHaveBeenCalledWith({
      where: { id: 'u-1' },
      data: { emailVerifiedAt: expect.any(Date) },
    });
    expect(h.users.assignRole).not.toHaveBeenCalled();
  });

  it('does not fall back to another contact when a login challenge has missing or stale delivery data', async () => {
    const h = makeHarness();
    h.users.findById.mockResolvedValue(makeUser());
    for (const contact of [{}, { ...emailContact, destination: 'old@example.test' }]) {
      h.otp.verifyForLogin.mockResolvedValue({
        consumed: { userId: 'u-1', purpose: 'LOGIN_OTP', ...contact },
      });
      await expect(h.svc.verifyOtp('challenge', '123456', ctx)).rejects.toMatchObject({
        response: { code: 'AUTH_OTP_INVALID' },
      });
    }
    expect(h.sessions.createForLogin).not.toHaveBeenCalled();
  });

  it('resends only for a currently eligible and still-owned destination', async () => {
    const h = makeHarness();
    h.users.findById.mockResolvedValue(makeUser());
    h.otp.resend.mockResolvedValue({
      userId: 'u-1',
      rawCode: '123456',
      purpose: 'LOGIN_OTP',
      expiresInSeconds: 300,
      ...emailContact,
    });
    await expect(h.svc.resendOtp('challenge', ctx)).resolves.toEqual({ expiresInSeconds: 300 });
    expect(h.delivery.dispatch).toHaveBeenCalledTimes(1);
    h.users.findById.mockResolvedValue(makeUser({ email: 'changed@example.test' }));
    await expect(h.svc.resendOtp('challenge', ctx)).rejects.toMatchObject({
      response: { code: 'AUTH_OTP_INVALID' },
    });
    expect(h.delivery.dispatch).toHaveBeenCalledTimes(1);
  });
});

describe('Staff sign-in policy', () => {
  function staffHarness() {
    const h = makeHarness();
    const role = {
      name: 'admin_assistant',
      isSystem: true,
      deletedAt: null,
      rolePermissions: STAFF_GRANTS.admin_assistant.map((key) => ({ permission: { key } })),
    };
    const account = {
      acceptedAt: null as Date | null,
      expiresAt: null,
      invitationExpiresAt: new Date(Date.now() + 60_000),
      user: { ...makeUser({ phoneNumber, emailVerifiedAt: null }), userRoles: [{ role }] },
    };
    h.users.findByEmail.mockResolvedValue(account.user);
    h.users.findByPhoneNumber.mockResolvedValue(account.user);
    h.users.findById.mockResolvedValue(account.user);
    h.users.listRoles.mockResolvedValue(account.user.userRoles as never);
    h.fakeTx.staffAccount.findUnique.mockResolvedValue(account);
    h.fakeTx.staffAccount.updateMany.mockImplementation(({ data }) => {
      account.acceptedAt = data.acceptedAt;
      return { count: 1 };
    });
    h.fakeTx.user.update.mockImplementation(({ data }) => Object.assign(account.user, data));
    jest.spyOn(h.delivery, 'dispatch').mockResolvedValue(undefined);
    return { ...h, account };
  }

  it.each([
    [phoneContact, emailContact],
    [emailContact, phoneContact],
  ])(
    'accepts once via %j and verifies the other contact only after a policy change',
    async (first, next) => {
      const h = staffHarness();
      for (const contact of [first, next]) {
        h.channels.getChannel.mockResolvedValue(contact.channel);
        const input = contact.channel === 'email' ? { email } : { phoneNumber };
        await h.svc.login(input, ctx);
        expect(h.delivery.enqueue).toHaveBeenLastCalledWith(
          expect.objectContaining({ ...contact, purpose: 'LOGIN_OTP' }),
          h.fakeTx,
        );
        const field = contact.channel === 'email' ? 'emailVerifiedAt' : 'phoneVerifiedAt';
        expect(h.account.user[field]).toBeNull();
        h.otp.verifyForLogin.mockResolvedValue({
          consumed: { userId: h.account.user.id, purpose: 'LOGIN_OTP', ...contact },
        });
        const result = await h.svc.verifyOtp('challenge', '123456', ctx);
        expect(result.roles).toEqual(['admin_assistant']);
        expect(h.fakeTx.user.update).toHaveBeenLastCalledWith({
          where: { id: h.account.user.id },
          data: { [field]: expect.any(Date) },
        });
        expect(h.fakeTx.staffAccount.updateMany).toHaveBeenCalledTimes(1);
        expect(h.fakeTx.auditEvent.create).toHaveBeenCalledTimes(1);
      }
      expect(h.sessions.createForLogin).toHaveBeenCalledTimes(2);
      expect(h.users.assignRole).not.toHaveBeenCalled();
    },
  );

  it('does not fall back to email for an existing employee without a phone', async () => {
    const h = staffHarness();
    h.account.acceptedAt = new Date();
    h.account.user.emailVerifiedAt = new Date();
    h.account.user.phoneNumber = null;
    h.channels.getChannel.mockResolvedValue('whatsapp');
    await h.svc.login({ email }, ctx);
    expect(h.otp.issue).not.toHaveBeenCalled();
    h.channels.getChannel.mockResolvedValue('email');
    await h.svc.login({ email }, ctx);
    expect(h.otp.issue).toHaveBeenCalledTimes(1);
  });

  it.each([emailContact, phoneContact])(
    'blocks %j after switching, including register, resend and verification',
    async (contact) => {
      const h = staffHarness();
      h.account.acceptedAt = new Date();
      h.account.user.emailVerifiedAt = new Date();
      h.account.user.phoneVerifiedAt = new Date();
      const input = contact.channel === 'email' ? { email } : { phoneNumber };
      h.channels.getChannel.mockResolvedValue(contact.channel === 'email' ? 'whatsapp' : 'email');
      await expect(h.svc.login(input, ctx)).resolves.toMatchObject({ channel: contact.channel });
      await h.svc.register({ ...profile, ...input }, ctx);
      expect(h.otp.issue).not.toHaveBeenCalled();
      const consumed = { userId: h.account.user.id, purpose: 'LOGIN_OTP' as const, ...contact };
      h.otp.verifyForLogin.mockResolvedValue({ consumed });
      h.otp.resend.mockResolvedValue({ ...consumed, rawCode: '123456', expiresInSeconds: 300 });
      const invalid = { response: { code: 'AUTH_OTP_INVALID' } };
      await expect(h.svc.resendOtp('challenge', ctx)).rejects.toMatchObject(invalid);
      await expect(h.svc.verifyOtp('challenge', '123456', ctx)).rejects.toMatchObject(invalid);
      expect(h.delivery.enqueue).not.toHaveBeenCalled();
      expect(h.sessions.createForLogin).not.toHaveBeenCalled();
    },
  );
});

describe('Contact enrollment', () => {
  const newEmail = 'new@example.test';
  const sessionId = 'session-a';
  const consumed = {
    userId: 'u-1',
    purpose: 'EMAIL_CONTACT_OTP' as const,
    channel: 'email' as const,
    destination: newEmail,
  };
  it('leaves the pending email off the account, binds the challenge to the live session, then promotes only its verified address', async () => {
    const h = makeHarness();
    h.users.findById.mockResolvedValue(makeUser());
    h.users.findByEmail.mockResolvedValue(null);
    await h.svc.requestEmailEnrollment('u-1', 'NEW@example.test', sessionId, ctx);
    expect(h.otp.issue).toHaveBeenCalledWith(
      'u-1',
      'EMAIL_CONTACT_OTP',
      h.fakeTx,
      { channel: 'email', destination: newEmail },
      h.preparedOtp,
      { sessionId },
    );
    expect(h.fakeTx.user.update).not.toHaveBeenCalled();
    h.otp.verifyForEmailEnrollment.mockResolvedValue({ consumed });
    await h.svc.verifyEmailEnrollment('u-1', 'challenge', '123456', sessionId, ctx);
    expect(h.otp.verifyForEmailEnrollment).toHaveBeenCalledWith('challenge', '123456', h.fakeTx, {
      userId: 'u-1',
      sessionId,
    });
    expect(h.fakeTx.user.update).toHaveBeenCalledWith({
      where: { id: 'u-1' },
      data: { email: newEmail, emailVerifiedAt: expect.any(Date) },
    });
    expect(h.otp.invalidateForUser).toHaveBeenCalledWith('u-1', h.fakeTx);
  });

  it('keeps enrollment scoped to the live originating session even if it is revoked during verification', async () => {
    const h = makeHarness();
    h.users.findById.mockResolvedValue(makeUser());
    h.fakeTx.$queryRaw.mockResolvedValue([]);
    h.otp.verifyForEmailEnrollment.mockResolvedValue({ consumed });
    await expect(
      h.svc.verifyEmailEnrollment('u-1', 'challenge', '123456', sessionId, ctx),
    ).rejects.toMatchObject({ response: { code: 'AUTH_INVALID_CREDENTIALS' } });
    expect(h.fakeTx.user.update).not.toHaveBeenCalled();
  });

  it('never sends or assigns another active account’s contact', async () => {
    const h = makeHarness();
    h.users.findById.mockResolvedValue(makeUser());
    h.users.findByEmail.mockResolvedValue(makeUser({ id: 'another', email: newEmail }));
    await h.svc.requestEmailEnrollment('u-1', newEmail, sessionId, ctx);
    expect(h.otp.issue).not.toHaveBeenCalled();
    h.otp.verifyForEmailEnrollment.mockResolvedValue({ consumed });
    await expect(
      h.svc.verifyEmailEnrollment('u-1', 'challenge', '123456', sessionId, ctx),
    ).rejects.toMatchObject({ response: { code: 'AUTH_OTP_INVALID' } });
    expect(h.fakeTx.user.update).not.toHaveBeenCalled();
  });

  it('allows the verified owner to reclaim a contact reserved only by an anonymous unused challenge', async () => {
    const h = makeHarness();
    h.users.findById.mockResolvedValue(makeUser());
    h.users.findByEmail.mockResolvedValue(pending({ id: 'reservation', email: newEmail }));
    h.otp.verifyForEmailEnrollment.mockResolvedValue({ consumed });
    await h.svc.verifyEmailEnrollment('u-1', 'challenge', '123456', sessionId, ctx);
    expect(h.otp.invalidateForUser).toHaveBeenCalledWith('reservation', h.fakeTx);
    expect(h.fakeTx.user.update).toHaveBeenCalledWith({
      where: { id: 'reservation' },
      data: expect.objectContaining({ status: 'DELETED', isActive: false }),
    });
    expect(h.fakeTx.user.update).toHaveBeenCalledWith({
      where: { id: 'u-1' },
      data: { email: newEmail, emailVerifiedAt: expect.any(Date) },
    });
  });

  it('verifies phone enrollment without changing email', async () => {
    const h = makeHarness();
    h.users.findById.mockResolvedValue(makeUser());
    h.users.findByPhoneNumber.mockResolvedValue(null);
    await h.svc.requestPhoneEnrollment('u-1', phoneNumber, sessionId, ctx);
    expect(h.otp.issue).toHaveBeenCalledWith(
      'u-1',
      'PHONE_VERIFICATION_OTP',
      h.fakeTx,
      phoneContact,
      h.preparedOtp,
      { sessionId },
    );
    h.otp.verifyForPhoneEnrollment.mockResolvedValue({
      consumed: { userId: 'u-1', purpose: 'PHONE_VERIFICATION_OTP', ...phoneContact },
    });
    await h.svc.verifyPhoneEnrollment('u-1', 'challenge', '123456', sessionId, ctx);
    expect(h.fakeTx.user.update).toHaveBeenCalledWith({
      where: { id: 'u-1' },
      data: { phoneNumber, phoneVerifiedAt: expect.any(Date) },
    });
  });

  it.each([
    { code: 'P2002', meta: { target: ['email'] } },
    { code: '23505', constraint: 'User_email_key' },
  ])('rolls back a raced enrollment with a generic error', async (error) => {
    const h = makeHarness();
    h.users.findById.mockResolvedValue(makeUser());
    h.users.findByEmail.mockResolvedValue(null);
    h.otp.verifyForEmailEnrollment.mockResolvedValue({ consumed });
    h.fakeTx.user.update.mockRejectedValueOnce(error);
    await expect(
      h.svc.verifyEmailEnrollment('u-1', 'challenge', '123456', sessionId, ctx),
    ).rejects.toMatchObject({ response: { code: 'AUTH_OTP_INVALID' } });
    expect(h.otp.invalidateForUser).not.toHaveBeenCalled();
  });
});

describe('AuthenticationService', () => {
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
