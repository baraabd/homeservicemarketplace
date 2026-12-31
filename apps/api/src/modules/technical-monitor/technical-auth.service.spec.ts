import { randomBytes } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import { TechnicalAuthService } from './technical-auth.service';

function fixture(roles = ['technical'], primaryAdminId?: string) {
  const user = {
    id: 'technical-user',
    email: 'technical@example.test',
    passwordHash: 'synthetic-hash',
    isActive: true,
    status: 'ACTIVE',
    deletedAt: null,
    lockedUntil: null,
    mfaEnabled: false,
  };
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    user: {
      findUnique: jest.fn().mockResolvedValue(user),
      findFirst: jest.fn().mockResolvedValue(null),
      update: jest.fn(),
    },
    userRole: {
      findFirst: jest.fn().mockResolvedValue({ roleId: 'admin' }),
      findMany: jest
        .fn()
        .mockResolvedValue(roles.map((name) => ({ role: { name, deletedAt: null } }))),
    },
  };
  const passwords = {
    verify: jest.fn().mockResolvedValue(true),
    needsRehash: jest.fn().mockReturnValue(false),
    hash: jest.fn(),
  };
  const attempts = {
    isLocked: jest.fn().mockReturnValue(false),
    recordFailure: jest.fn(),
    recordSuccess: jest.fn(),
  };
  const sessions = {
    createForLogin: jest.fn().mockResolvedValue({ session: {}, access: {}, refresh: {} }),
  };
  const audit = { record: jest.fn() };
  const limiter = { consume: jest.fn().mockResolvedValue({ isBlocked: false }) };
  let committed = false;
  const transactions = {
    run: jest.fn(async (fn: (value: typeof tx) => Promise<unknown>) => {
      const result = await fn(tx);
      committed = true;
      return result;
    }),
  };
  const service = new TechnicalAuthService(
    { client: tx } as never,
    transactions as never,
    passwords as never,
    attempts as never,
    sessions as never,
    audit as never,
    limiter as never,
    { get: (key: string) => (key === 'PRIMARY_ADMIN_USER_ID' ? primaryAdminId : 0) } as never,
    {} as never,
  );
  const context = {
    device: { ipAddress: '127.0.0.1', userAgent: 'synthetic-test', clientKind: 'WEB' as const },
    requestId: 'request-1',
  };
  return {
    service,
    tx,
    user,
    passwords,
    attempts,
    sessions,
    audit,
    limiter,
    context,
    committed: () => committed,
  };
}

describe('technical account administration', () => {
  it.each([undefined, 'other-admin', 'admin'])(
    'denies provisioning and password reset without a live, verified primary (configured ID %s)',
    async (configured) => {
      const f = fixture(['technical'], configured);
      const password = randomBytes(24).toString('base64url');
      await expect(
        f.service.createAccount(
          { email: 'new@example.test', password, firstName: 'New', lastName: 'Staff' },
          'admin',
        ),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        f.service.updateAccount(f.user.id, { password, active: false }, 'admin'),
      ).rejects.toMatchObject({ status: 403 });
      expect(f.tx.user.findUnique).not.toHaveBeenCalled();
      expect(f.tx.user.update).not.toHaveBeenCalled();
      expect(f.audit.record).not.toHaveBeenCalled();
      expect(f.committed()).toBe(false);
    },
  );
});

describe('isolated technical password sign-in', () => {
  it('creates only a technical session after password proof', async () => {
    const f = fixture();
    const password = randomBytes(24).toString('base64url');
    const result = await f.service.login(' TECHNICAL@EXAMPLE.TEST ', password, f.context);
    expect(result.roles).toEqual(['technical']);
    expect(f.passwords.verify).toHaveBeenCalledWith(f.user.passwordHash, password);
    expect(f.sessions.createForLogin).toHaveBeenCalledWith(
      expect.objectContaining({ roles: ['technical'], userId: f.user.id }),
      f.tx,
    );
    expect(f.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'LOGIN_SUCCESS' }),
      f.tx,
    );
  });
  it.each([['admin'], ['customer'], ['provider'], ['technical', 'admin']])(
    'cannot bypass existing OTP or combine privileges: %j',
    async (...roles) => {
      const f = fixture(roles as string[]);
      await expect(f.service.login(f.user.email, 'submitted-password', f.context)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(f.sessions.createForLogin).not.toHaveBeenCalled();
      expect(f.attempts.recordFailure).not.toHaveBeenCalled();
    },
  );
  it('commits failed-attempt counters and audit before returning the neutral refusal', async () => {
    const f = fixture();
    f.passwords.verify.mockResolvedValue(false);
    await expect(f.service.login(f.user.email, 'submitted-password', f.context)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(f.attempts.recordFailure).toHaveBeenCalledWith(f.user.id, f.tx);
    expect(f.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'LOGIN_FAILED' }),
      f.tx,
    );
    expect(f.committed()).toBe(true);
  });
  it('performs dummy credential work for a nonexistent account and issues no session', async () => {
    const f = fixture();
    f.tx.user.findUnique.mockResolvedValue(null as never);
    await expect(
      f.service.login('unknown@example.test', 'submitted-password', f.context),
    ).rejects.toThrow(UnauthorizedException);
    expect(f.passwords.verify).toHaveBeenCalledWith(undefined, 'submitted-password');
    expect(f.sessions.createForLogin).not.toHaveBeenCalled();
  });
  it.each(['locked', 'suspended', 'mfa'] as const)('fails closed for %s accounts', async (kind) => {
    const f = fixture();
    if (kind === 'locked') f.attempts.isLocked.mockReturnValue(true);
    if (kind === 'suspended') f.user.status = 'SUSPENDED';
    if (kind === 'mfa') f.user.mfaEnabled = true;
    await expect(f.service.login(f.user.email, 'submitted-password', f.context)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(f.sessions.createForLogin).not.toHaveBeenCalled();
  });
  it('charges a shared email-identity budget without placing the email into the key', async () => {
    const f = fixture();
    f.limiter.consume.mockResolvedValue({ isBlocked: true });
    await expect(f.service.login(f.user.email, 'submitted-password', f.context)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(f.limiter.consume.mock.calls[0][0]).toMatchObject({
      bucket: 'technical:login:identity',
      limit: 10,
      windowMs: 900000,
    });
    expect(JSON.stringify(f.limiter.consume.mock.calls)).not.toContain(f.user.email);
    expect(f.passwords.verify).not.toHaveBeenCalled();
  });
});
